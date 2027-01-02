using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace BusyClawdHook
{
    internal static class Program
    {
        private const uint CREATE_NO_WINDOW = 0x08000000;
        private const uint CREATE_NEW_PROCESS_GROUP = 0x00000200;
        private const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
        private const uint CREATE_BREAKAWAY_FROM_JOB = 0x01000000;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct STARTUPINFO
        {
            public int cb;
            public string lpReserved;
            public string lpDesktop;
            public string lpTitle;
            public int dwX;
            public int dwY;
            public int dwXSize;
            public int dwYSize;
            public int dwXCountChars;
            public int dwYCountChars;
            public int dwFillAttribute;
            public int dwFlags;
            public short wShowWindow;
            public short cbReserved2;
            public IntPtr lpReserved2;
            public IntPtr hStdInput;
            public IntPtr hStdOutput;
            public IntPtr hStdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_INFORMATION
        {
            public IntPtr hProcess;
            public IntPtr hThread;
            public int dwProcessId;
            public int dwThreadId;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CreateProcess(
            string lpApplicationName,
            StringBuilder lpCommandLine,
            IntPtr lpProcessAttributes,
            IntPtr lpThreadAttributes,
            bool bInheritHandles,
            uint dwCreationFlags,
            IntPtr lpEnvironment,
            string lpCurrentDirectory,
            ref STARTUPINFO lpStartupInfo,
            out PROCESS_INFORMATION lpProcessInformation);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        private static bool IsPidAlive(string pidPath)
        {
            try
            {
                if (!File.Exists(pidPath)) return false;
                string raw = File.ReadAllText(pidPath, Encoding.UTF8).Trim();
                int pid;
                if (!int.TryParse(raw, out pid) || pid < 1)
                {
                    DateTime mtime = File.GetLastWriteTimeUtc(pidPath);
                    return (DateTime.UtcNow - mtime).TotalSeconds < 10.0;
                }
                using (Process p = Process.GetProcessById(pid))
                {
                    return !p.HasExited;
                }
            }
            catch
            {
                return false;
            }
        }

        // Reserve time for starting the worker and writing the 5-second hook response.
        private const int MaxProbeMs = 1500;
        private const int ProbeBudgetMs = 5000 - MaxProbeMs;

        // Calling ReadToEnd on an untrusted shim can allocate without limit.
        // Drain the stream, but retain only a short version line.
        private static async System.Threading.Tasks.Task<string> ReadVersion(StreamReader reader)
        {
            var buffer = new char[128];
            var line = new StringBuilder();
            int count;
            while ((count = await reader.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false)) > 0)
            {
                if (line.Length + count <= buffer.Length) line.Append(buffer, 0, count);
                else return null;
            }
            return line.ToString().Trim();
        }

        private static bool IsNode20OrNewer(string path, Stopwatch elapsed)
        {
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) return false;
            try
            {
                FileVersionInfo info = FileVersionInfo.GetVersionInfo(path);
                if (!string.IsNullOrEmpty(info.ProductName)
                    && info.ProductName.IndexOf("Node.js", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return info.FileMajorPart >= 20;
                }
            }
            catch { }

            long deadline = Math.Min(elapsed.ElapsedMilliseconds + MaxProbeMs, ProbeBudgetMs);
            if (elapsed.ElapsedMilliseconds >= deadline) return false;
            try
            {
                var psi = new ProcessStartInfo(path, "-v");
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.RedirectStandardInput = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.EnvironmentVariables.Remove("NODE_OPTIONS");
                psi.EnvironmentVariables.Remove("NODE_PATH");
                using (Process p = Process.Start(psi))
                {
                    if (p == null) return false;
                    try
                    {
                        p.StandardInput.Close();
                        var output = ReadVersion(p.StandardOutput);
                        var errors = p.StandardError.BaseStream.CopyToAsync(Stream.Null);
                        if (!p.WaitForExit((int)Math.Max(0L, deadline - elapsed.ElapsedMilliseconds))
                            || p.ExitCode != 0
                            || !output.Wait((int)Math.Max(0L, deadline - elapsed.ElapsedMilliseconds))
                            || !errors.Wait((int)Math.Max(0L, deadline - elapsed.ElapsedMilliseconds)))
                            return false;
                        string version = output.Result;
                        if (string.IsNullOrEmpty(version)) return false;
                        if (version[0] == 'v' || version[0] == 'V') version = version.Substring(1);
                        Version parsed;
                        return Version.TryParse(version, out parsed) && parsed.Major >= 20;
                    }
                    finally
                    {
                        try { if (!p.HasExited) p.Kill(); } catch { }
                    }
                }
            }
            catch { return false; }
        }

        private static string FindNvmNode20Plus(string nvmDir, Func<string, bool> usable)
        {
            if (string.IsNullOrEmpty(nvmDir) || !Directory.Exists(nvmDir)) return null;
            try
            {
                var candidates = new System.Collections.Generic.List<Tuple<Version, string>>();
                foreach (string dir in Directory.GetDirectories(nvmDir, "v*"))
                {
                    string name = Path.GetFileName(dir).Substring(1);
                    Version version;
                    if (!Version.TryParse(name.Contains(".") ? name : name + ".0", out version)
                        || version.Major < 20) continue;
                    candidates.Add(Tuple.Create(version, dir));
                }
                candidates.Sort((a, b) => b.Item1.CompareTo(a.Item1));
                foreach (var item in candidates)
                {
                    string candidate = Path.Combine(item.Item2, "node.exe");
                    if (usable(candidate)) return candidate;
                    candidate = Path.Combine(item.Item2, "bin", "node.exe");
                    if (usable(candidate)) return candidate;
                }
            }
            catch { }
            return null;
        }

        private static System.Collections.Generic.IEnumerable<string> SearchEntries(string value)
        {
            bool quoted = false;
            var item = new StringBuilder();
            foreach (char c in value)
            {
                if (c == '"') quoted = !quoted;
                else if (c == ';' && !quoted)
                {
                    if (item.Length > 0) yield return item.ToString().Trim();
                    item.Clear();
                }
                else item.Append(c);
            }
            if (item.Length > 0 && !quoted) yield return item.ToString().Trim();
        }


        private static string FindNodeRuntime(out bool needsElectronAsNode)
        {
            needsElectronAsNode = false;
            var elapsed = Stopwatch.StartNew();
            var tried = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
            Func<string, bool> usable = path => tried.Add(path) && IsNode20OrNewer(path, elapsed);

            string overrideNode = Environment.GetEnvironmentVariable("BUSY_CLAWD_NODE");
            if (!string.IsNullOrEmpty(overrideNode) && File.Exists(overrideNode))
            {
                needsElectronAsNode = string.Equals(Path.GetFileName(overrideNode), "Antigravity.exe", StringComparison.OrdinalIgnoreCase);
                return overrideNode;
            }

            // Test seam matching start.sh: when BUSY_CLAWD_SYSTEM_NODES is set, check only those paths first.
            string systemNodes = Environment.GetEnvironmentVariable("BUSY_CLAWD_SYSTEM_NODES");
            if (systemNodes != null)
            {
                foreach (string path in SearchEntries(systemNodes))
                {
                    if (usable(path)) return path;
                }
            }
            else
            {
                string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
                string pfNode = Path.Combine(pf, "nodejs", "node.exe");
                if (usable(pfNode)) return pfNode;
            }

            foreach (string d in SearchEntries(Environment.GetEnvironmentVariable("PATH") ?? ""))
            {
                if (d.Length == 0) continue;
                try
                {
                    string candidate = Path.Combine(d, "node.exe");
                    if (usable(candidate)) return candidate;
                }
                catch { }
            }

            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            string nvmSymlink = Environment.GetEnvironmentVariable("NVM_SYMLINK");
            string[] mgrCandidates = new string[]
            {
                string.IsNullOrEmpty(nvmSymlink) ? "" : Path.Combine(nvmSymlink, "node.exe"),
                Path.Combine(localApp, "Volta", "bin", "node.exe"),
                Path.Combine(userProfile, ".volta", "bin", "node.exe"),
                Path.Combine(appData, "fnm", "aliases", "default", "node.exe"),
                Path.Combine(localApp, "fnm", "aliases", "default", "node.exe"),
                Path.Combine(userProfile, ".fnm", "aliases", "default", "node.exe"),
                Path.Combine(localApp, "mise", "shims", "node.exe"),
                Path.Combine(userProfile, ".local", "share", "mise", "shims", "node.exe")
            };
            for (int i = 0; i < mgrCandidates.Length; i++)
            {
                if (usable(mgrCandidates[i])) return mgrCandidates[i];
            }

            string nvmHome = Environment.GetEnvironmentVariable("NVM_HOME");
            string[] nvmDirs = new string[]
            {
                nvmHome ?? "",
                Path.Combine(appData, "nvm"),
                Path.Combine(localApp, "nvm"),
                Path.Combine(userProfile, ".nvm", "versions", "node")
            };
            for (int i = 0; i < nvmDirs.Length; i++)
            {
                string found = FindNvmNode20Plus(nvmDirs[i], usable);
                if (found != null) return found;
            }

            // Fallback to Antigravity's bundled Electron Node runtime (ELECTRON_RUN_AS_NODE=1)
            // when no standalone Node 20+ is installed.
            string[] agyCandidates = new string[]
            {
                Path.Combine(localApp, "Programs", "Antigravity", "Antigravity.exe"),
                Path.Combine(userProfile, "AppData", "Local", "Programs", "Antigravity", "Antigravity.exe")
            };
            for (int i = 0; i < agyCandidates.Length; i++)
            {
                if (File.Exists(agyCandidates[i]))
                {
                    needsElectronAsNode = true;
                    return agyCandidates[i];
                }
            }

            return null;
        }

        private static IntPtr BuildUnicodeEnvBlock(bool setElectronAsNode, string dataDir)
        {
            var dict = new System.Collections.Generic.SortedDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (System.Collections.DictionaryEntry entry in Environment.GetEnvironmentVariables())
            {
                string k = entry.Key as string;
                string v = entry.Value as string;
                if (string.IsNullOrEmpty(k) || v == null) continue;
                if (string.Equals(k, "NODE_OPTIONS", StringComparison.OrdinalIgnoreCase)) continue;
                if (string.Equals(k, "NODE_PATH", StringComparison.OrdinalIgnoreCase)) continue;
                dict[k] = v;
            }
            if (setElectronAsNode)
            {
                dict["ELECTRON_RUN_AS_NODE"] = "1";
            }
            if (!dict.ContainsKey("PLUGIN_DATA") && !string.IsNullOrEmpty(dataDir))
            {
                dict["PLUGIN_DATA"] = dataDir;
            }
            var sb = new StringBuilder();
            foreach (var kv in dict)
            {
                sb.Append(kv.Key).Append('=').Append(kv.Value).Append('\0');
            }
            sb.Append('\0');
            return Marshal.StringToHGlobalUni(sb.ToString());
        }

        private static void SpawnDetached(string exe, string liveScript, string runtimeDir, string dataDir, bool electronAsNode)
        {
            STARTUPINFO si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            PROCESS_INFORMATION pi;
            StringBuilder cmd = new StringBuilder();
            cmd.Append('"').Append(exe).Append("\" \"").Append(liveScript).Append("\" worker");

            IntPtr envBlock = BuildUnicodeEnvBlock(electronAsNode, dataDir);
            try
            {
                uint baseFlags = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP | CREATE_UNICODE_ENVIRONMENT;
                bool started = CreateProcess(exe, cmd, IntPtr.Zero, IntPtr.Zero, false, baseFlags | CREATE_BREAKAWAY_FROM_JOB, envBlock, runtimeDir, ref si, out pi);
                if (!started)
                {
                    cmd.Clear();
                    cmd.Append('"').Append(exe).Append("\" \"").Append(liveScript).Append("\" worker");
                    started = CreateProcess(exe, cmd, IntPtr.Zero, IntPtr.Zero, false, baseFlags, envBlock, runtimeDir, ref si, out pi);
                }
                if (started)
                {
                    CloseHandle(pi.hThread);
                    CloseHandle(pi.hProcess);
                }
            }
            finally
            {
                Marshal.FreeHGlobal(envBlock);
            }
        }

        public static int Main(string[] args)
        {
            // Never read stdin (may include user prompt) and always emit "{}" on stdout.
            try
            {
                if (!string.IsNullOrEmpty(Environment.GetEnvironmentVariable("SSH_CONNECTION")))
                {
                    Console.WriteLine("{}");
                    return 0;
                }
                string mode = (args != null && args.Length > 0 && !string.IsNullOrEmpty(args[0])) ? args[0] : "prompt";
                string dataDir = Environment.GetEnvironmentVariable("PLUGIN_DATA");
                if (string.IsNullOrEmpty(dataDir))
                {
                    string home = Environment.GetEnvironmentVariable("ANTIGRAVITY_HOME");
                    if (string.IsNullOrEmpty(home))
                    {
                        home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".gemini", "antigravity");
                    }
                    dataDir = Path.Combine(home, "plugin_data", "busy-clawd-for-antigravity");
                }

                string pausedPath = Path.Combine(dataDir, "paused");
                string pidPath = Path.Combine(dataDir, "crew.pid");

                if (string.Equals(mode, "session", StringComparison.OrdinalIgnoreCase))
                {
                    try { if (File.Exists(pausedPath)) File.Delete(pausedPath); } catch { }
                }

                bool shouldLaunch = !File.Exists(pausedPath) && !IsPidAlive(pidPath);
                if (shouldLaunch)
                {
                    string root = Environment.GetEnvironmentVariable("PLUGIN_ROOT");
                    if (string.IsNullOrEmpty(root))
                    {
                        string selfDir = Path.GetDirectoryName(typeof(Program).Assembly.Location);
                        root = Path.GetDirectoryName(selfDir);
                    }
                    string runtimeDir = Path.Combine(root, "runtime");
                    string liveScript = Path.Combine(runtimeDir, "live.mjs");
                    bool electronAsNode;
                    string runtimeExe = FindNodeRuntime(out electronAsNode);
                    if (!string.IsNullOrEmpty(runtimeExe) && File.Exists(liveScript))
                    {
                        SpawnDetached(runtimeExe, liveScript, runtimeDir, dataDir, electronAsNode);
                    }
                }
            }
            catch { }

            Console.WriteLine("{}");
            return 0;
        }
    }
}
