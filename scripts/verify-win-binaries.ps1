# Compares committed Windows .NET Framework executables against freshly built
# ones at the IL and metadata level (TypeDefinitions, MethodDefinitions,
# per-method IL SHA-256, and AssemblyReferences).
#
# Requires PowerShell 7+ (pwsh), which bundles System.Reflection.Metadata.
# Exit codes:
#   0 - All checked assemblies are IL- and reference-identical
#   1 - One or more differences found
#   2 - Unexpected error (missing file, invalid PE, etc.)

param(
    [Parameter(Mandatory = $true)][string]$Committed,
    [Parameter(Mandatory = $true)][string]$Built
)

$ErrorActionPreference = "Stop"

function Get-Sha256Hex([byte[]]$bytes) {
    if ($null -eq $bytes -or $bytes.Length -eq 0) { return "EMPTY" }
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        return ([System.BitConverter]::ToString($sha.ComputeHash($bytes))).Replace("-", "")
    } finally {
        $sha.Dispose()
    }
}

function Get-TypeFullName($reader, $typeHandle) {
    $td = $reader.GetTypeDefinition($typeHandle)
    $name = $reader.GetString($td.Name)
    $ns = $reader.GetString($td.Namespace)
    if ($td.IsNested) {
        $decl = $td.GetDeclaringType()
        $parent = Get-TypeFullName $reader $decl
        return "$parent+$name"
    }
    if ([string]::IsNullOrEmpty($ns)) { return $name }
    return "$ns.$name"
}

function Inspect-Assembly([string]$path) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Assembly not found: $path"
    }
    $fs = [System.IO.File]::OpenRead($path)
    $pe = [System.Reflection.PortableExecutable.PEReader]::new($fs)
    try {
        $reader = [System.Reflection.Metadata.PEReaderExtensions]::GetMetadataReader($pe)
        $methods = [System.Collections.Generic.Dictionary[string, string]]::new([System.StringComparer]::Ordinal)
        $counts = [System.Collections.Generic.Dictionary[string, int]]::new([System.StringComparer]::Ordinal)
        $typeCount = 0
        foreach ($th in $reader.TypeDefinitions) {
            $typeCount++
            $tname = Get-TypeFullName $reader $th
            $td = $reader.GetTypeDefinition($th)
            foreach ($mh in $td.GetMethods()) {
                $md = $reader.GetMethodDefinition($mh)
                $mname = $reader.GetString($md.Name)
                $sigBytes = $reader.GetBlobBytes($md.Signature)
                $sigHash = (Get-Sha256Hex $sigBytes).Substring(0, 8)
                $baseKey = "${tname}::${mname}[$sigHash]"
                $idx = 0
                if ($counts.ContainsKey($baseKey)) { $idx = $counts[$baseKey] + 1 }
                $counts[$baseKey] = $idx
                $key = if ($idx -eq 0) { $baseKey } else { "${baseKey}#$idx" }

                if ($md.RelativeVirtualAddress -ne 0) {
                    $body = [System.Reflection.Metadata.PEReaderExtensions]::GetMethodBody($pe, $md.RelativeVirtualAddress)
                    $ilBytes = $body.GetILBytes()
                    $ilHash = Get-Sha256Hex $ilBytes
                } else {
                    $ilHash = "NO_BODY"
                }
                $methods[$key] = $ilHash
            }
        }
        $refs = @()
        foreach ($ah in $reader.AssemblyReferences) {
            $ar = $reader.GetAssemblyReference($ah)
            $refs += "$($reader.GetString($ar.Name)) ($($ar.Version))"
        }
        $refs = @($refs | Sort-Object)
        return [pscustomobject]@{
            Path      = $path
            TypeCount = $typeCount
            Methods   = $methods
            Refs      = $refs
        }
    } finally {
        $pe.Dispose()
        $fs.Dispose()
    }
}

function Compare-Pair([string]$name, [string]$pathA, [string]$pathB) {
    $a = Inspect-Assembly $pathA
    $b = Inspect-Assembly $pathB

    $onlyA = @()
    $onlyB = @()
    $diffIL = @()
    $sameIL = 0

    foreach ($k in ($a.Methods.Keys | Sort-Object)) {
        if (-not $b.Methods.ContainsKey($k)) {
            $onlyA += $k
        } elseif ($a.Methods[$k] -ne $b.Methods[$k]) {
            $diffIL += $k
        } else {
            $sameIL++
        }
    }
    foreach ($k in ($b.Methods.Keys | Sort-Object)) {
        if (-not $a.Methods.ContainsKey($k)) {
            $onlyB += $k
        }
    }

    $refsA = $a.Refs -join ', '
    $refsB = $b.Refs -join ', '
    $refsMatch = ($refsA -ceq $refsB)
    $identical = ($a.TypeCount -eq $b.TypeCount) -and ($onlyA.Count -eq 0) -and ($onlyB.Count -eq 0) -and ($diffIL.Count -eq 0) -and $refsMatch

    [Console]::Out.WriteLine("${name}: types=$($a.TypeCount)/$($b.TypeCount) methods=$($a.Methods.Count)/$($b.Methods.Count) sameIL=$sameIL onlyCommitted=$($onlyA.Count) onlyBuilt=$($onlyB.Count) diffIL=$($diffIL.Count) refsMatch=$refsMatch")
    if ($onlyA.Count -gt 0) {
        [Console]::Out.WriteLine("  Only in committed (up to 50):")
        $onlyA | Select-Object -First 50 | ForEach-Object { [Console]::Out.WriteLine("    - $_") }
    }
    if ($onlyB.Count -gt 0) {
        [Console]::Out.WriteLine("  Only in built (up to 50):")
        $onlyB | Select-Object -First 50 | ForEach-Object { [Console]::Out.WriteLine("    - $_") }
    }
    if ($diffIL.Count -gt 0) {
        [Console]::Out.WriteLine("  Differing IL (up to 50):")
        $diffIL | Select-Object -First 50 | ForEach-Object { [Console]::Out.WriteLine("    ~ $_") }
    }
    if (-not $refsMatch) {
        [Console]::Out.WriteLine("  AssemblyRefs committed: $refsA")
        [Console]::Out.WriteLine("  AssemblyRefs built:     $refsB")
    }
    return $identical
}

try {
    $allMatch = $true
    foreach ($exe in @('BusyClawdForAntigravity.exe', 'hook.exe')) {
        $ok = Compare-Pair $exe (Join-Path $Committed $exe) (Join-Path $Built $exe)
        if (-not $ok) { $allMatch = $false }
    }
    if ($allMatch) { exit 0 } else { exit 1 }
} catch {
    [Console]::Error.WriteLine("verify-win-binaries.ps1 error: $($_.Exception.Message)")
    exit 2
}
