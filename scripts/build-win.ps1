param(
    [string]$WebView2Sdk = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$nativeDir = Join-Path $root "native-win"
$pluginDir = Join-Path $root "plugins\busy-clawd-for-antigravity"
$runtimeDir = Join-Path $pluginDir "runtime"
$scriptsDir = Join-Path $pluginDir "scripts"

$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$wpf = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\WPF"
if (-not (Test-Path $csc)) {
    throw "Missing .NET Framework 4.x x64 compiler at $csc"
}

$tempBuild = $null
try {
    if (-not $WebView2Sdk) {
        $existingCore = Join-Path $runtimeDir "Microsoft.Web.WebView2.Core.dll"
        $existingWin = Join-Path $runtimeDir "Microsoft.Web.WebView2.WinForms.dll"
        $existingLoader = Join-Path $runtimeDir "WebView2Loader.dll"
        $existingLicense = Join-Path $runtimeDir "WebView2-LICENSE.txt"
        if ((Test-Path $existingCore) -and (Test-Path $existingWin) -and (Test-Path $existingLoader) -and (Test-Path $existingLicense)) {
            $wvCore = $existingCore
            $wvWin = $existingWin
            $wvLoader = $existingLoader
            $wvLicense = $existingLicense
        } else {
            $tempBuild = Join-Path ([System.IO.Path]::GetTempPath()) ("busy-clawd-wv2-" + [System.Guid]::NewGuid().ToString("N").Substring(0, 8))
            New-Item -ItemType Directory -Force -Path $tempBuild | Out-Null
            $nupkg = Join-Path $tempBuild "webview2.nupkg"
            $sdkDir = Join-Path $tempBuild "sdk"
            $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.2903.40/microsoft.web.webview2.1.0.2903.40.nupkg"
            Write-Host "Downloading Microsoft.Web.WebView2 1.0.2903.40 SDK..."
            Invoke-WebRequest -Uri $url -OutFile $nupkg -UseBasicParsing
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            [System.IO.Compression.ZipFile]::ExtractToDirectory($nupkg, $sdkDir)
            $WebView2Sdk = $sdkDir
        }
    }

    if ($WebView2Sdk) {
        $wvCore = Join-Path $WebView2Sdk "lib\net462\Microsoft.Web.WebView2.Core.dll"
        $wvWin = Join-Path $WebView2Sdk "lib\net462\Microsoft.Web.WebView2.WinForms.dll"
        $wvLoader = Join-Path $WebView2Sdk "runtimes\win-x64\native\WebView2Loader.dll"
        $wvLicense = Join-Path $WebView2Sdk "LICENSE.txt"
        New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
        Copy-Item $wvCore (Join-Path $runtimeDir "Microsoft.Web.WebView2.Core.dll") -Force
        Copy-Item $wvWin (Join-Path $runtimeDir "Microsoft.Web.WebView2.WinForms.dll") -Force
        Copy-Item $wvLoader (Join-Path $runtimeDir "WebView2Loader.dll") -Force
        if (-not (Test-Path $wvLicense)) {
            throw "Missing WebView2 LICENSE.txt in SDK at $wvLicense"
        }
        Copy-Item $wvLicense (Join-Path $runtimeDir "WebView2-LICENSE.txt") -Force
        $wvCore = Join-Path $runtimeDir "Microsoft.Web.WebView2.Core.dll"
        $wvWin = Join-Path $runtimeDir "Microsoft.Web.WebView2.WinForms.dll"
    }

    New-Item -ItemType Directory -Force -Path $runtimeDir, $scriptsDir | Out-Null
    $overlayExe = Join-Path $runtimeDir "BusyClawdForAntigravity.exe"
    $hookExe = Join-Path $scriptsDir "hook.exe"
    $manifest = Join-Path $nativeDir "app.manifest"

    & $csc /nologo /target:winexe /platform:x64 /optimize+ `
        "/win32manifest:$manifest" `
        "/out:$overlayExe" `
        /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll `
        "/r:$wpf\WindowsBase.dll" "/r:$wpf\UIAutomationClient.dll" "/r:$wpf\UIAutomationTypes.dll" `
        "/r:$wvCore" "/r:$wvWin" `
        (Join-Path $nativeDir "Composer.cs") (Join-Path $nativeDir "Program.cs")
    if ($LASTEXITCODE -ne 0) { throw "Failed to compile BusyClawdForAntigravity.exe" }

    & $csc /nologo /target:exe /platform:x64 /optimize+ `
        "/out:$hookExe" `
        /r:System.dll /r:System.Core.dll `
        (Join-Path $nativeDir "Hook.cs")
    if ($LASTEXITCODE -ne 0) { throw "Failed to compile hook.exe" }

    Write-Host "Built $overlayExe and $hookExe"
} finally {
    if ($tempBuild -and (Test-Path $tempBuild)) {
        Remove-Item -Recurse -Force $tempBuild -ErrorAction SilentlyContinue
    }
}
