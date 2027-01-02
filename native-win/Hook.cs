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

        private static string FindNodeRuntime(out bool needsElectronAsNode)
        {
            needsElectronAsNode = false;
            // Prefer Antigravity's bundled Electron Node (v24+, zero external install required)
            // unless user explicitly overrides BUSY_CLAWD_NODE.
            string overrideNode = Environment.GetEnvironmentVariable("BUSY_CLAWD_NODE");
            if (!string.IsNullOrEmpty(overrideNode) && File.Exists(overrideNode))
            {
                return overrideNode;
            }

            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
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

            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pfNode = Path.Combine(pf, "nodejs", "node.exe");
            if (File.Exists(pfNode)) return pfNode;

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] dirs = pathEnv.Split(';');
            for (int i = 0; i < dirs.Length; i++)
            {
                string d = dirs[i].Trim();
                if (d.Length == 0) continue;
                try
                {
                    string candidate = Path.Combine(d, "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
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
