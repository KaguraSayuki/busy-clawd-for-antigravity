using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace BusyClawdForAntigravity
{
    internal static class NativeWin32
    {
        public const int GWL_EXSTYLE = -20;
        public const int WS_EX_TRANSPARENT = 0x00000020;
        public const int WS_EX_TOOLWINDOW = 0x00000080;
        public const int WS_EX_LAYERED = 0x00080000;
        public const int WS_EX_NOACTIVATE = 0x08000000;
        public const int WS_EX_TOPMOST = 0x00000008;

        public const uint LWA_ALPHA = 0x00000002;
        public const int WM_ERASEBKGND = 0x0014;
        public const int WM_MOUSEACTIVATE = 0x0021;
        public const int MA_NOACTIVATE = 3;

        public const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        public const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        public const int DWMWA_BORDER_COLOR = 34;
        public const int DWMWCP_DONOTROUND = 1;
        public const int DWMWCP_ROUND = 2;
        public const uint DWMWA_COLOR_NONE = 0xFFFFFFFE;
        public const uint DWMWA_COLOR_DEFAULT = 0xFFFFFFFF;

        public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint SWP_SHOWWINDOW = 0x0040;
        public const uint SWP_NOZORDER = 0x0004;
        public const int SW_HIDE = 0;
        public const int SW_SHOWNOACTIVATE = 4;

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left, Top, Right, Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MARGINS
        {
            public int Left, Right, Top, Bottom;
        }

        [DllImport("user32.dll")]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("user32.dll")]
        public static extern uint GetDpiForWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint crKey, byte bAlpha, uint dwFlags);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("dwmapi.dll")]
        public static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS pMarInset);

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref uint pvAttribute, int cbAttribute);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool DestroyIcon(IntPtr hIcon);
    }

    internal sealed class HostPrefs
    {
        public string webPrefs;
        public double scale = 2.0;
        public bool sidePanel = false;
        public bool stacked = false;
        public bool precise = true;
        public bool alwaysVisible = false;
        public double yOffset = 0.0;
    }

    internal sealed class TargetWindow : IEquatable<TargetWindow>
    {
        public IntPtr Hwnd;
        public int Pid;
        public double DpiScale;
        public RectD DipFrame;
        public NativeWin32.RECT PhysFrame;

        public bool Equals(TargetWindow other)
        {
            if (other == null) return false;
            return Hwnd == other.Hwnd && Pid == other.Pid
                && Math.Abs(DpiScale - other.DpiScale) < 0.001
                && DipFrame == other.DipFrame;
        }
    }

    internal sealed class OverlayForm : Form
    {
        private static readonly double[] ZoomLevels = new double[] { 1.0, 1.5, 2.0, 3.0, 4.0 };
        private static readonly HashSet<string> TargetNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "Antigravity", "Gemini"
        };

        private readonly bool pluginMode;
        private readonly bool demoMode;
        private readonly bool smokeMode;
        private readonly bool isolatedMode;
        private readonly string screenshotPath;
        private readonly string runtimeDir;
        private readonly string dataDir;
        private readonly string prefsPath;
        private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 2 * 1024 * 1024 };
        private readonly object stdoutLock = new object();

        private HostPrefs hostPrefs = new HostPrefs();
        private WebView2 webView;
        private NotifyIcon trayIcon;
        private ContextMenuStrip contextMenu;
        private System.Windows.Forms.Timer refreshTimer;
        private System.Windows.Forms.Timer demoTimer;

        private bool loaded = false;
        private bool settingsOpen = false;
        private bool menuOpen = false;
        private bool menuFromOverlay = false;
        private bool parallel = true;
        private bool pinnedThread = false;
        private bool question = false;
        private bool clickThrough = true;
        private int helpers = 0;
        private int mains = 0;
        private int halos = 0;
        private string placement = "hidden";
        private string latestDoingJson = null;

        private List<RectD> hits = new List<RectD>();
        private double vpWidth = 0;
        private double vpHeight = 0;
        private double vpGap = 0;
        private double vpZoom = 0;

        private TargetWindow currentWin = null;
        private TargetWindow lastKnownWin = null;
        private Composer measured = null;
        private ComposerProbe probe = null;
        private bool probing = false;
        private int probeEpoch = 0;
        private readonly Stopwatch hostClock = Stopwatch.StartNew();
        private long lastMeasureTicks = 0;
        private long searchStartedTicks = 0;
        private int refreshTicks = 0;
        private int demoStep = 0;

        private double currentDpiScale = 1.0;
        private int overlayPhysX = 0;
        private int overlayPhysY = 0;
        private int overlayPhysW = 0;
        private int overlayPhysH = 0;
        private bool overlayVisible = false;

        public OverlayForm(bool plugin, bool demo, bool smoke, bool testMode, string screenshot, string runtime, string data)
        {
            pluginMode = plugin;
            demoMode = demo;
            smokeMode = smoke;
            isolatedMode = smoke || testMode;
            screenshotPath = screenshot;
            runtimeDir = runtime;
            dataDir = data;
            prefsPath = Path.Combine(dataDir, "win-prefs.json");

            LoadPrefs();

            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            BackColor = Color.Black;
            Opacity = 1.0;
            Location = new Point(-32000, -32000);
            Size = new Size(200, 128);

            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.Opaque, true);

            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.DefaultBackgroundColor = Color.Transparent;
            Controls.Add(webView);

            Load += OnFormLoad;
            FormClosing += OnFormClosing;
        }

        protected override bool ShowWithoutActivation
        {
            get { return !settingsOpen; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= NativeWin32.WS_EX_TOOLWINDOW
                    | NativeWin32.WS_EX_TOPMOST
                    | NativeWin32.WS_EX_LAYERED
                    | NativeWin32.WS_EX_NOACTIVATE
                    | NativeWin32.WS_EX_TRANSPARENT;
                return cp;
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == NativeWin32.WM_ERASEBKGND)
            {
                m.Result = new IntPtr(1);
                return;
            }
            if (m.Msg == NativeWin32.WM_MOUSEACTIVATE && !settingsOpen)
            {
                m.Result = new IntPtr(NativeWin32.MA_NOACTIVATE);
                return;
            }
            base.WndProc(ref m);
        }

        protected override void OnPaintBackground(PaintEventArgs e)
        {
            // Keep DWM glass surface alpha=0 in floating mode.
        }

        private void ApplyDwmWindowChrome(bool forSettings)
        {
            if (!IsHandleCreated) return;
            try
            {
                NativeWin32.MARGINS margins = new NativeWin32.MARGINS { Left = -1, Right = -1, Top = -1, Bottom = -1 };
                NativeWin32.DwmExtendFrameIntoClientArea(Handle, ref margins);

                int corner = NativeWin32.DWMWCP_DONOTROUND;
                NativeWin32.DwmSetWindowAttribute(Handle, NativeWin32.DWMWA_WINDOW_CORNER_PREFERENCE, ref corner, sizeof(int));

                uint border = NativeWin32.DWMWA_COLOR_NONE;
                NativeWin32.DwmSetWindowAttribute(Handle, NativeWin32.DWMWA_BORDER_COLOR, ref border, sizeof(uint));

                NativeWin32.SetLayeredWindowAttributes(Handle, 0, 255, NativeWin32.LWA_ALPHA);
            }
            catch { }
        }

        private void SetExStyleFlags(bool transparentClick, bool noActivate)
        {
            if (!IsHandleCreated) return;
            long ex = NativeWin32.GetWindowLongPtr(Handle, NativeWin32.GWL_EXSTYLE).ToInt64();
            ex |= NativeWin32.WS_EX_LAYERED | NativeWin32.WS_EX_TOOLWINDOW | NativeWin32.WS_EX_TOPMOST;
            if (transparentClick) ex |= NativeWin32.WS_EX_TRANSPARENT;
            else ex &= ~NativeWin32.WS_EX_TRANSPARENT;
            if (noActivate) ex |= NativeWin32.WS_EX_NOACTIVATE;
            else ex &= ~NativeWin32.WS_EX_NOACTIVATE;
            NativeWin32.SetWindowLongPtr(Handle, NativeWin32.GWL_EXSTYLE, new IntPtr(ex));
        }

        private void LoadPrefs()
        {
            try
            {
                if (!File.Exists(prefsPath)) return;
                string raw = File.ReadAllText(prefsPath, Encoding.UTF8);
                HostPrefs parsed = json.Deserialize<HostPrefs>(raw);
                if (parsed != null)
                {
                    if (!ZoomLevels.Contains(parsed.scale)) parsed.scale = 2.0;
                    hostPrefs = parsed;
                }
            }
            catch { }
        }

        private void SavePrefs()
        {
            if (isolatedMode) return;
            try
            {
                Directory.CreateDirectory(dataDir);
                string tmp = prefsPath + ".tmp";
                File.WriteAllText(tmp, json.Serialize(hostPrefs), Encoding.UTF8);
                if (File.Exists(prefsPath)) File.Delete(prefsPath);
                File.Move(tmp, prefsPath);
            }
            catch { }
        }

        private async void OnFormLoad(object sender, EventArgs e)
        {
            ApplyDwmWindowChrome(false);
            if (!isolatedMode) SetupTray();

            try
            {
                string userData = isolatedMode
                    ? Path.Combine(Path.GetTempPath(), "BusyClawdTestWV2-" + Process.GetCurrentProcess().Id)
                    : Path.Combine(dataDir, "webview2");
                Directory.CreateDirectory(userData);
                var env = await CoreWebView2Environment.CreateAsync(null, userData);
                await webView.EnsureCoreWebView2Async(env);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("Busy Clawd for Antigravity: WebView2 init failed: " + ex.Message);
                Application.Exit();
                return;
            }

            CoreWebView2 core = webView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;

            core.SetVirtualHostNameToFolderMapping(
                "busy-clawd.local",
                runtimeDir,
                CoreWebView2HostResourceAccessKind.Allow);

            StringBuilder initJs = new StringBuilder();
            initJs.AppendLine("window.webkit = { messageHandlers: { busy: { postMessage: function(o) { window.chrome.webview.postMessage(o); } } } };");
            if (isolatedMode && pluginMode)
            {
                initJs.AppendLine("window.busyPrefs = '{\"motion\":\"still\"}';");
            }
            else if (!isolatedMode && !string.IsNullOrEmpty(hostPrefs.webPrefs))
            {
                initJs.Append("window.busyPrefs = ");
                initJs.Append(json.Serialize(hostPrefs.webPrefs));
                initJs.AppendLine(";");
            }
            initJs.AppendLine("window.addEventListener('contextmenu', function(e) { e.preventDefault(); window.chrome.webview.postMessage({ __contextMenu: true }); });");
            initJs.AppendLine("window.addEventListener('keydown', function(e) { if (e.key === 'Escape' && !document.body.classList.contains('floating')) { e.preventDefault(); window.chrome.webview.postMessage({ __escapeSettings: true }); } });");
            await core.AddScriptToExecuteOnDocumentCreatedAsync(initJs.ToString());

            core.WebMessageReceived += OnWebMessage;
            core.NavigationCompleted += OnNavigationCompleted;
            core.ProcessFailed += OnWebProcessFailed;
            webView.DefaultBackgroundColor = Color.Transparent;
            core.Navigate("https://busy-clawd.local/index.html?native=1");

            if (pluginMode)
            {
                StartStdinReader();
            }
            else if (demoMode)
            {
                StartDemoLoop();
            }

            if (!isolatedMode)
            {
                refreshTimer = new System.Windows.Forms.Timer();
                refreshTimer.Interval = 45;
                refreshTimer.Tick += OnRefreshTick;
                refreshTimer.Start();
            }
        }

        private async void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (!e.IsSuccess)
            {
                Console.Error.WriteLine("Busy Clawd for Antigravity: navigation failed: " + e.WebErrorStatus);
                Application.Exit();
                return;
            }
            try
            {
                string check = await webView.CoreWebView2.ExecuteScriptAsync(
                    "typeof window.updateDoing === 'function' && typeof window.showSettings === 'function' && typeof window.resizeCrew === 'function' && document.body.classList.contains('floating')");
                if (check != "true")
                {
                    Console.Error.WriteLine("Busy Clawd for Antigravity: native UI check failed: " + check);
                    Application.Exit();
                    return;
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("Busy Clawd for Antigravity: eval error: " + ex.Message);
                Application.Exit();
                return;
            }

            loaded = true;
            ReportCrew(true);

            if (!string.IsNullOrEmpty(latestDoingJson))
            {
                PushDoingToWeb(latestDoingJson);
            }

            if (smokeMode)
            {
                await RunSmokeTest();
                return;
            }

            if (!string.IsNullOrEmpty(screenshotPath))
            {
                await RunScreenshotTest();
                return;
            }

            // Hide initial offscreen bootstrap surface until UpdateAnchor places it onscreen.
            overlayVisible = true;
            HideOverlay(false);
            if (!isolatedMode) UpdateAnchor();
        }

        private void OnWebProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            loaded = false;
            vpWidth = vpHeight = vpGap = vpZoom = 0;
            hits = new List<RectD>();
            if (settingsOpen) SetSettings(false);
            try
            {
                if (webView != null && webView.CoreWebView2 != null)
                {
                    webView.CoreWebView2.Reload();
                }
            }
            catch { }
        }

        private async Task RunSmokeTest()
        {
            try
            {
                Composer.VerifyGeometry();
                await webView.CoreWebView2.ExecuteScriptAsync("window.resizeCrew({width:736,height:96,gap:180,zoom:1.5})");
                await webView.CoreWebView2.ExecuteScriptAsync("window.updateDoing({act:'command',task:'command',computer:0,helpers:[],born:0}, false)");
                await Task.Delay(250);
                string res = await webView.CoreWebView2.ExecuteScriptAsync(
                    "(() => { " +
                    "if (location.search !== '?native=1' || !document.body.classList.contains('floating')) return 'bad_mode'; " +
                    "if (document.getElementById('status').textContent !== '正在运行命令') return 'bad_status'; " +
                    "window.showSettings(true); " +
                    "if (document.body.classList.contains('floating') || document.querySelectorAll('#panel canvas').length < 2) return 'bad_settings'; " +
                    "document.querySelector('nav button:last-child').click(); " +
                    "if (!document.getElementById('parallel').checked) return 'bad_parallel_init'; " +
                    "document.getElementById('parallel').click(); " +
                    "if (document.getElementById('parallel').checked) return 'bad_parallel_off'; " +
                    "window.setParallel(true); " +
                    "if (!document.getElementById('parallel').checked) return 'bad_parallel_on'; " +
                    "const halo = document.getElementById('halo'); " +
                    "if (!halo.checked) return 'bad_halo_init'; " +
                    "document.getElementById('close').click(); " +
                    "if (!document.body.classList.contains('floating')) return 'bad_close'; " +
                    "const actor = document.getElementById('actor'); " +
                    "const cur = {act:'command',task:'command',computer:1,helpers:[1,2,3],born:3}; " +
                    "const unread = {act:'idle',task:null,computer:0,helpers:[],born:0,seat:2,unread:true}; " +
                    "const doing = {...cur,desks:[{...cur,seat:1,persistent:true},unread]}; " +
                    "for (let i=0;i<84;i++) window.updateDoing(doing,true); " +
                    "if (actor.width !== 1472 || actor.height !== 192) return 'bad_canvas_size'; " +
                    "const px = actor.getContext('2d').getImageData(0,0,actor.width,actor.height).data; " +
                    "let dot=false,left=false,right=false,gapDirty=false; " +
                    "for (let p=0;p<px.length;p+=4){ if(!px[p+3]) continue; const x=(p/4)%actor.width; " +
                    "if(x>=556&&x<916) gapDirty=true; if(px[p]===255&&px[p+1]===77&&px[p+2]===82) dot=true; " +
                    "if(x<556) left=true; if(x>=916) right=true; } " +
                    "if (!dot || !left || !right || gapDirty) return 'bad_pixels:'+[dot,left,right,gapDirty].join(','); " +
                    "return 'PASS'; })()");
                if (res != "\"PASS\"")
                {
                    Console.Error.WriteLine("SMOKE_FAIL " + res);
                    Environment.ExitCode = 1;
                }
                else
                {
                    Console.WriteLine("Busy Clawd for Antigravity Windows WebView2 smoke test passed");
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("SMOKE_FAIL " + ex.Message);
                Environment.ExitCode = 1;
            }
            Application.Exit();
        }

        private async Task RunScreenshotTest()
        {
            try
            {
                Screen scr = Screen.PrimaryScreen;
                uint dpi = NativeWin32.GetDpiForWindow(Handle);
                double sc = dpi > 0 ? dpi / 96.0 : 1.0;
                int wDip = 640, hDip = 128;
                int physW = (int)Math.Round(wDip * sc);
                int physH = (int)Math.Round(hDip * sc);
                int physX = (scr.Bounds.Width - physW) / 2;
                int physY = (scr.Bounds.Height - physH) / 2;

                SetExStyleFlags(true, true);
                ApplyDwmWindowChrome(false);
                NativeWin32.SetWindowPos(Handle, NativeWin32.HWND_TOPMOST, physX, physY, physW, physH,
                    NativeWin32.SWP_NOACTIVATE | NativeWin32.SWP_SHOWWINDOW);
                Show();
                await webView.CoreWebView2.ExecuteScriptAsync(
                    string.Format("window.resizeCrew({{width:{0},height:{1},gap:180,zoom:2}})", wDip, hDip));
                await webView.CoreWebView2.ExecuteScriptAsync(
                    "window.updateDoing({act:'command',task:'command',computer:0,helpers:[1,2],born:2,desks:[{act:'command',task:'command',computer:0,helpers:[1,2],born:2,seat:1},{act:'idle',task:null,computer:0,helpers:[],born:0,seat:2,unread:true}]}, false)");
                await Task.Delay(900);

                int pad = 24;
                int capX = Math.Max(0, physX - pad);
                int capY = Math.Max(0, physY - pad);
                int capW = Math.Min(scr.Bounds.Width - capX, physW + pad * 2);
                int capH = Math.Min(scr.Bounds.Height - capY, physH + pad * 2);
                using (Bitmap bmp = new Bitmap(capW, capH, PixelFormat.Format32bppArgb))
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.CopyFromScreen(capX, capY, 0, 0, new Size(capW, capH), CopyPixelOperation.SourceCopy);
                    bmp.Save(screenshotPath, ImageFormat.Png);
                }
                Console.WriteLine("SCREENSHOT_OK " + screenshotPath);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("SCREENSHOT_FAIL " + ex.Message);
                Environment.ExitCode = 1;
            }
            Application.Exit();
        }

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            Dictionary<string, object> msg;
            try
            {
                msg = json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
            }
            catch { return; }
            if (msg == null) return;

            if (msg.ContainsKey("__contextMenu"))
            {
                ShowContextMenuAtCursor();
                return;
            }
            if (msg.ContainsKey("__escapeSettings"))
            {
                if (settingsOpen) ToggleSettings();
                return;
            }

            if (msg.ContainsKey("hits"))
            {
                var nextHits = new List<RectD>();
                var rawHits = msg["hits"] as System.Collections.IEnumerable;
                if (rawHits != null)
                {
                    foreach (object item in rawHits)
                    {
                        var arr = item as System.Collections.IList;
                        if (arr != null && arr.Count == 4)
                        {
                            double x = Convert.ToDouble(arr[0]);
                            double y = Convert.ToDouble(arr[1]);
                            double w = Convert.ToDouble(arr[2]);
                            double h = Convert.ToDouble(arr[3]);
                            if (!double.IsNaN(x) && !double.IsNaN(y) && w > 0 && h > 0)
                            {
                                nextHits.Add(new RectD(x, y, w, h));
                            }
                        }
                    }
                }
                hits = nextHits;
                UpdatePointer();
            }

            if (msg.ContainsKey("helpers") && msg.ContainsKey("mains") && msg.ContainsKey("halos"))
            {
                int h = Convert.ToInt32(msg["helpers"]);
                int m = Convert.ToInt32(msg["mains"]);
                int r = Convert.ToInt32(msg["halos"]);
                if (h != helpers || m != mains || r != halos)
                {
                    helpers = h;
                    mains = m;
                    halos = r;
                    ReportCrew(false);
                }
            }

            if (msg.ContainsKey("parallel") && msg["parallel"] is bool)
            {
                bool p = (bool)msg["parallel"];
                if (p != parallel)
                {
                    parallel = p;
                    ReportCrew(false);
                    RebuildMenu();
                }
            }

            if (!isolatedMode)
            {
                if (msg.ContainsKey("settings") && msg["settings"] is bool)
                {
                    SetSettings((bool)msg["settings"]);
                }
                if (msg.ContainsKey("prefs") && msg["prefs"] is string)
                {
                    string s = (string)msg["prefs"];
                    if (s.Length < 1000000)
                    {
                        hostPrefs.webPrefs = s;
                        SavePrefs();
                    }
                }
                if (msg.ContainsKey("quit") && msg["quit"] is bool && (bool)msg["quit"])
                {
                    QuitAll();
                }
            }
        }

        private void StartStdinReader()
        {
            Thread t = new Thread(delegate()
            {
                try
                {
                    using (StreamReader reader = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8))
                    {
                        string line;
                        while ((line = reader.ReadLine()) != null)
                        {
                            string captured = line.Trim();
                            if (captured.Length == 0) continue;
                            try
                            {
                                BeginInvoke(new Action(delegate() { ReceiveDoing(captured); }));
                            }
                            catch { break; }
                        }
                    }
                }
                catch { }
                try
                {
                    BeginInvoke(new Action(delegate() { Application.Exit(); }));
                }
                catch { }
            });
            t.IsBackground = true;
            t.Start();
        }

        private void StartDemoLoop()
        {
            string[] states = new string[]
            {
                "{\"act\":\"ponder\",\"task\":null,\"computer\":0,\"helpers\":[],\"born\":0}",
                "{\"act\":\"command\",\"task\":\"command\",\"computer\":0,\"helpers\":[],\"born\":0}",
                "{\"act\":\"read\",\"task\":\"read\",\"computer\":0,\"helpers\":[1],\"born\":1}",
                "{\"act\":\"code\",\"task\":\"code\",\"computer\":0,\"helpers\":[1,2],\"born\":2}",
                "{\"act\":\"web\",\"task\":\"web\",\"computer\":0,\"helpers\":[1],\"born\":2}",
                "{\"act\":\"done\",\"task\":null,\"computer\":0,\"helpers\":[],\"born\":2}"
            };
            demoTimer = new System.Windows.Forms.Timer();
            demoTimer.Interval = 3500;
            demoTimer.Tick += delegate
            {
                ReceiveDoing(states[demoStep % states.Length]);
                demoStep++;
            };
            demoTimer.Start();
            ReceiveDoing(states[0]);
        }

        private void ReceiveDoing(string doingJson)
        {
            latestDoingJson = doingJson;
            try
            {
                var obj = json.Deserialize<Dictionary<string, object>>(doingJson);
                if (obj != null)
                {
                    bool pending = obj.ContainsKey("question") && obj["question"] is bool && (bool)obj["question"];
                    if (pending != question)
                    {
                        question = pending;
                        probeEpoch++;
                        if (measured != null) measured.Card = null;
                        if (!isolatedMode) UpdateAnchor();
                    }
                }
            }
            catch { }
            if (loaded) PushDoingToWeb(doingJson);
        }

        private void PushDoingToWeb(string doingJson)
        {
            if (!loaded || webView.CoreWebView2 == null) return;
            try
            {
                string hidden = (!overlayVisible).ToString().ToLowerInvariant();
                string serialized = json.Serialize(doingJson);
                webView.CoreWebView2.ExecuteScriptAsync("window.updateDoing(JSON.parse(" + serialized + "), " + hidden + ")");
            }
            catch { }
        }

        private void SendStdout(string line)
        {
            if (!pluginMode) return;
            lock (stdoutLock)
            {
                try
                {
                    Console.Out.WriteLine(line);
                    Console.Out.Flush();
                }
                catch { }
            }
        }

        private void ReportCrew(bool ready)
        {
            if (!pluginMode || !loaded) return;
            string line = string.Format(
                "{{\"ready\":{0},\"helpers\":{1},\"mains\":{2},\"halos\":{3},\"parallel\":{4},\"placement\":\"{5}\"}}",
                ready ? "true" : "false", helpers, mains, halos, parallel ? "true" : "false", placement);
            SendStdout(line);
        }

        private void SetPlacement(string value)
        {
            if (placement == value) return;
            placement = value;
            ReportCrew(false);
        }

        private TargetWindow FindTargetWindow()
        {
            IntPtr fg = NativeWin32.GetForegroundWindow();
            if (fg == IntPtr.Zero) return null;

            // Keep target while settings panel or our context menu is focused.
            if (fg == Handle && settingsOpen && lastKnownWin != null && NativeWin32.IsWindow(lastKnownWin.Hwnd) && !NativeWin32.IsIconic(lastKnownWin.Hwnd))
            {
                return MeasureWindow(lastKnownWin.Hwnd, lastKnownWin.Pid);
            }

            uint fgPid = 0;
            NativeWin32.GetWindowThreadProcessId(fg, out fgPid);
            if (fgPid != 0 && IsTargetProcess((int)fgPid))
            {
                TargetWindow t = MeasureWindow(fg, (int)fgPid);
                if (t != null)
                {
                    lastKnownWin = t;
                    return t;
                }
            }

            if (hostPrefs.alwaysVisible)
            {
                if (lastKnownWin != null && NativeWin32.IsWindow(lastKnownWin.Hwnd) && NativeWin32.IsWindowVisible(lastKnownWin.Hwnd) && !NativeWin32.IsIconic(lastKnownWin.Hwnd))
                {
                    return MeasureWindow(lastKnownWin.Hwnd, lastKnownWin.Pid);
                }
                foreach (string name in TargetNames)
                {
                    try
                    {
                        foreach (Process p in Process.GetProcessesByName(name))
                        {
                            if (p.MainWindowHandle != IntPtr.Zero && NativeWin32.IsWindowVisible(p.MainWindowHandle) && !NativeWin32.IsIconic(p.MainWindowHandle))
                            {
                                TargetWindow t = MeasureWindow(p.MainWindowHandle, p.Id);
                                if (t != null)
                                {
                                    lastKnownWin = t;
                                    return t;
                                }
                            }
                        }
                    }
                    catch { }
                }
            }

            return null;
        }

        private readonly Dictionary<int, bool> pidCache = new Dictionary<int, bool>();
        private bool IsTargetProcess(int pid)
        {
            bool cached;
            if (pidCache.TryGetValue(pid, out cached)) return cached;
            bool match = false;
            try
            {
                using (Process p = Process.GetProcessById(pid))
                {
                    string name = p.ProcessName;
                    match = TargetNames.Contains(name) || name.StartsWith("Antigravity", StringComparison.OrdinalIgnoreCase);
                }
            }
            catch { }
            if (pidCache.Count > 128) pidCache.Clear();
            pidCache[pid] = match;
            return match;
        }

        private static TargetWindow MeasureWindow(IntPtr hwnd, int pid)
        {
            if (hwnd == IntPtr.Zero || !NativeWin32.IsWindowVisible(hwnd) || NativeWin32.IsIconic(hwnd)) return null;
            NativeWin32.RECT r;
            int hr = NativeWin32.DwmGetWindowAttribute(hwnd, NativeWin32.DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(NativeWin32.RECT)));
            if (hr != 0)
            {
                if (!NativeWin32.GetWindowRect(hwnd, out r)) return null;
            }
            uint dpi = NativeWin32.GetDpiForWindow(hwnd);
            double scale = dpi > 0 ? dpi / 96.0 : 1.0;
            double w = (r.Right - r.Left) / scale;
            double h = (r.Bottom - r.Top) / scale;
            if (w < 380 || h < 240 || r.Left < -10000) return null;

            return new TargetWindow
            {
                Hwnd = hwnd,
                Pid = pid,
                DpiScale = scale,
                PhysFrame = r,
                DipFrame = new RectD(r.Left / scale, r.Top / scale, w, h)
            };
        }

        private void HideOverlay(bool clearCache)
        {
            if (overlayVisible)
            {
                overlayVisible = false;
                if (IsHandleCreated) NativeWin32.ShowWindow(Handle, NativeWin32.SW_HIDE);
            }
            if (clearCache)
            {
                if (currentWin != null) probeEpoch++;
                currentWin = null;
                probe = null;
                measured = null;
            }
            if (settingsOpen)
            {
                settingsOpen = false;
                if (loaded && webView.CoreWebView2 != null)
                {
                    try { webView.CoreWebView2.ExecuteScriptAsync("window.showSettings(false)"); } catch { }
                }
            }
            SetPlacement("hidden");
        }

        private void UpdateAnchor()
        {
            if (settingsOpen)
            {
                LayoutOverlay();
                return;
            }
            if (menuOpen) return;
            TargetWindow target = FindTargetWindow();
            if (target == null)
            {
                HideOverlay(false);
                return;
            }

            if (currentWin == null || !currentWin.Equals(target))
            {
                TargetWindow old = currentWin;
                probeEpoch++;
                currentWin = target;
                if (old != null && old.Hwnd == target.Hwnd && old.Pid == target.Pid
                    && Math.Abs(old.DipFrame.Width - target.DipFrame.Width) < 0.5
                    && Math.Abs(old.DipFrame.Height - target.DipFrame.Height) < 0.5
                    && measured != null)
                {
                    double dx = target.DipFrame.MinX - old.DipFrame.MinX;
                    double dy = target.DipFrame.MinY - old.DipFrame.MinY;
                    measured = new Composer(
                        measured.Box.OffsetBy(dx, dy),
                        measured.Card.HasValue ? (RectD?)measured.Card.Value.OffsetBy(dx, dy) : null,
                        measured.TrailingControl.HasValue ? (RectD?)measured.TrailingControl.Value.OffsetBy(dx, dy) : null,
                        measured.CenterGap);
                }
                else
                {
                    measured = null;
                    searchStartedTicks = hostClock.ElapsedMilliseconds;
                    probe = null;
                }
            }

            LayoutOverlay();

            if (settingsOpen || !hostPrefs.precise || probing) return;
            if (probe == null) probe = new ComposerProbe(target.Pid);

            int gen = probeEpoch;
            ComposerProbe activeProbe = probe;
            RectD? prev = measured != null ? (RectD?)measured.Box : null;
            bool split = hostPrefs.sidePanel;
            bool pendingQ = question;
            probing = true;

            Task.Run(delegate()
            {
                Composer result = null;
                try
                {
                    result = activeProbe.Measure(target.DipFrame, target.DpiScale, prev, split, pendingQ);
                }
                catch { }
                try
                {
                    BeginInvoke(new Action(delegate()
                    {
                        probing = false;
                        if (probeEpoch != gen || currentWin == null || !currentWin.Equals(target) || settingsOpen || !hostPrefs.precise)
                            return;
                        if (result != null)
                        {
                            lastMeasureTicks = hostClock.ElapsedMilliseconds;
                            if (!result.SameGeometry(measured) || placement != "measured")
                            {
                                measured = result;
                                LayoutOverlay();
                            }
                        }
                    }));
                }
                catch { probing = false; }
            });
        }

        private void LayoutOverlay()
        {
            if (currentWin == null)
            {
                HideOverlay(false);
                return;
            }
            RectD w = currentWin.DipFrame;
            double dpi = currentWin.DpiScale;
            currentDpiScale = dpi;

            RectD rect;
            string mode;
            if (settingsOpen)
            {
                double sw = Math.Min(660, w.Width - 12);
                double sh = Math.Min(540, w.Height - 12);
                rect = new RectD(Math.Round(w.MidX - sw / 2.0), Math.Round(w.MidY - sh / 2.0), Math.Round(sw), Math.Round(sh));
                mode = "settings";
            }
            else
            {
                Composer composer = measured != null
                    ? measured.Clone()
                    : Composer.Estimate(w, hostPrefs.sidePanel, question, hostPrefs.stacked, hostPrefs.precise);
                if (question && !composer.Card.HasValue && w.Height > 310)
                {
                    RectD b = composer.Box;
                    composer.Card = new RectD(b.MinX, b.MinY - 161, b.Width, 153);
                }
                ComposerLayout? alignedOpt = composer.ComputeLayout(w, hostPrefs.scale, hostPrefs.yOffset);
                if (!alignedOpt.HasValue)
                {
                    HideOverlay(false);
                    return;
                }
                ComposerLayout aligned = alignedOpt.Value;
                rect = aligned.Frame;
                UpdateViewport(rect.Width, rect.Height, aligned.Gap, hostPrefs.scale);
                if (measured != null)
                {
                    mode = (hostClock.ElapsedMilliseconds - lastMeasureTicks > 700) ? "holding" : "measured";
                }
                else
                {
                    mode = "estimated";
                }
            }

            int px = (int)Math.Round(rect.MinX * dpi);
            int py = (int)Math.Round(rect.MinY * dpi);
            int pw = Math.Max(1, (int)Math.Round(rect.Width * dpi));
            int ph = Math.Max(1, (int)Math.Round(rect.Height * dpi));

            if (!overlayVisible || px != overlayPhysX || py != overlayPhysY || pw != overlayPhysW || ph != overlayPhysH)
            {
                bool wasVisible = overlayVisible;
                overlayPhysX = px;
                overlayPhysY = py;
                overlayPhysW = pw;
                overlayPhysH = ph;
                SetBounds(px, py, pw, ph);
                webView.Bounds = new Rectangle(0, 0, pw, ph);
                uint swpFlags = NativeWin32.SWP_SHOWWINDOW | (settingsOpen ? 0u : NativeWin32.SWP_NOACTIVATE);
                NativeWin32.SetWindowPos(Handle, NativeWin32.HWND_TOPMOST, px, py, pw, ph, swpFlags);
                overlayVisible = true;
                if (!wasVisible)
                {
                    ApplyDwmWindowChrome(settingsOpen);
                }
            }
            SetPlacement(mode);
        }

        private void UpdateViewport(double w, double h, double gap, double zoom)
        {
            if (!loaded || webView.CoreWebView2 == null) return;
            if (Math.Abs(w - vpWidth) < 0.1 && Math.Abs(h - vpHeight) < 0.1
                && Math.Abs(gap - vpGap) < 0.1 && Math.Abs(zoom - vpZoom) < 0.01) return;
            vpWidth = w;
            vpHeight = h;
            vpGap = gap;
            vpZoom = zoom;
            hits = new List<RectD>();
            if (!settingsOpen) SetClickThrough(true);
            string script = string.Format(
                System.Globalization.CultureInfo.InvariantCulture,
                "window.resizeCrew({{width:{0:F1},height:{1:F1},gap:{2:F1},zoom:{3:F2}}})",
                w, h, gap, zoom);
            try { webView.CoreWebView2.ExecuteScriptAsync(script); } catch { }
        }

        private void SetClickThrough(bool value)
        {
            if (clickThrough == value) return;
            clickThrough = value;
            SetExStyleFlags(value, !settingsOpen);
        }

        private void UpdatePointer()
        {
            if (settingsOpen || !overlayVisible) return;
            Point p = Cursor.Position;
            double localX = (p.X - overlayPhysX) / currentDpiScale;
            double localY = (p.Y - overlayPhysY) / currentDpiScale;
            bool insideOverlay = localX >= 0 && localY >= 0 && localX <= vpWidth && localY <= vpHeight;
            bool inGap = Math.Abs(localX - vpWidth / 2.0) < vpGap / 2.0;
            bool hit = false;
            if (insideOverlay && !inGap)
            {
                for (int i = 0; i < hits.Count; i++)
                {
                    if (hits[i].Contains(localX, localY))
                    {
                        hit = true;
                        break;
                    }
                }
            }
            SetClickThrough(!hit);
        }

        private void OnRefreshTick(object sender, EventArgs e)
        {
            refreshTicks++;
            if (refreshTicks % 3 == 0) UpdateAnchor();
            UpdatePointer();
        }

        private void SetupTray()
        {
            contextMenu = new ContextMenuStrip();
            contextMenu.Opening += delegate
            {
                menuOpen = true;
                RebuildMenu();
            };
            contextMenu.Closed += delegate
            {
                menuOpen = false;
                if (menuFromOverlay)
                {
                    menuFromOverlay = false;
                    if (!settingsOpen && lastKnownWin != null && NativeWin32.IsWindow(lastKnownWin.Hwnd))
                    {
                        NativeWin32.SetForegroundWindow(lastKnownWin.Hwnd);
                    }
                }
            };
            trayIcon = new NotifyIcon();
            trayIcon.Text = "Busy Clawd for Antigravity";
            trayIcon.Icon = LoadTrayIcon();
            trayIcon.ContextMenuStrip = contextMenu;
            trayIcon.Visible = true;
            trayIcon.DoubleClick += delegate { ToggleSettings(); };
            RebuildMenu();
        }

        private Icon LoadTrayIcon()
        {
            try
            {
                string parent = Path.GetDirectoryName(runtimeDir);
                string[] candidates = new string[]
                {
                    Path.Combine(parent, "assets", "clawd.png"),
                    Path.Combine(parent, "docs", "clawd.png")
                };
                for (int i = 0; i < candidates.Length; i++)
                {
                    if (!File.Exists(candidates[i])) continue;
                    using (Bitmap bmp = new Bitmap(candidates[i]))
                    {
                        IntPtr hIcon = bmp.GetHicon();
                        try
                        {
                            using (Icon tmp = Icon.FromHandle(hIcon))
                            {
                                return (Icon)tmp.Clone();
                            }
                        }
                        finally
                        {
                            NativeWin32.DestroyIcon(hIcon);
                        }
                    }
                }
            }
            catch { }
            return SystemIcons.Application;
        }

        private void RebuildMenu()
        {
            if (contextMenu == null) return;
            contextMenu.Items.Clear();

            var settingsItem = new ToolStripMenuItem(settingsOpen ? "关闭设置" : "设置…");
            settingsItem.Click += delegate { ToggleSettings(); };
            contextMenu.Items.Add(settingsItem);

            if (pluginMode)
            {
                var parallelItem = new ToolStripMenuItem("每个并行对话一只主 Clawd");
                parallelItem.Checked = parallel;
                parallelItem.Click += delegate
                {
                    if (loaded && webView.CoreWebView2 != null)
                    {
                        try { webView.CoreWebView2.ExecuteScriptAsync("window.setParallel(" + (!parallel ? "true" : "false") + ")"); } catch { }
                    }
                };
                contextMenu.Items.Add(parallelItem);

                var pinItem = new ToolStripMenuItem("锁定当前会话");
                pinItem.Checked = pinnedThread;
                pinItem.Click += delegate
                {
                    pinnedThread = !pinnedThread;
                    SendStdout(pinnedThread ? "{\"pin\":true}" : "{\"pin\":false}");
                    RebuildMenu();
                };
                contextMenu.Items.Add(pinItem);
            }

            contextMenu.Items.Add(new ToolStripSeparator());

            string stateLabel;
            if (placement == "measured") stateLabel = "实时贴靠";
            else if (placement == "holding") stateLabel = "保持上次实测位置";
            else if (placement == "hidden") stateLabel = "已隐藏";
            else if (placement == "settings") stateLabel = "设置面板";
            else stateLabel = hostPrefs.precise ? "按窗口估算（等待定位）" : "按窗口估算";

            var statusItem = new ToolStripMenuItem("输入框上沿 · " + stateLabel);
            statusItem.Enabled = false;
            contextMenu.Items.Add(statusItem);

            var preciseItem = new ToolStripMenuItem("实时跟随输入框");
            preciseItem.Checked = hostPrefs.precise;
            preciseItem.Click += delegate
            {
                hostPrefs.precise = !hostPrefs.precise;
                SavePrefs();
                probeEpoch++;
                probe = null;
                measured = null;
                UpdateAnchor();
                RebuildMenu();
            };
            contextMenu.Items.Add(preciseItem);

            var sideItem = new ToolStripMenuItem("估算布局 · 右侧分栏");
            sideItem.Checked = hostPrefs.sidePanel;
            sideItem.Click += delegate
            {
                hostPrefs.sidePanel = !hostPrefs.sidePanel;
                SavePrefs();
                UpdateAnchor();
                RebuildMenu();
            };
            contextMenu.Items.Add(sideItem);

            var stackItem = new ToolStripMenuItem("估算布局 · 双排输入框");
            stackItem.Checked = hostPrefs.stacked;
            stackItem.Click += delegate
            {
                hostPrefs.stacked = !hostPrefs.stacked;
                SavePrefs();
                UpdateAnchor();
                RebuildMenu();
            };
            contextMenu.Items.Add(stackItem);

            var alwaysItem = new ToolStripMenuItem("切到其他窗口时保持显示");
            alwaysItem.Checked = hostPrefs.alwaysVisible;
            alwaysItem.Click += delegate
            {
                hostPrefs.alwaysVisible = !hostPrefs.alwaysVisible;
                SavePrefs();
                UpdateAnchor();
                RebuildMenu();
            };
            contextMenu.Items.Add(alwaysItem);

            var nudgeMenu = new ToolStripMenuItem(string.Format("位置微调（当前 {0:+#;-#;0}px）", (int)hostPrefs.yOffset));
            var upItem = new ToolStripMenuItem("上移 8px");
            upItem.Click += delegate { hostPrefs.yOffset -= 8; SavePrefs(); LayoutOverlay(); RebuildMenu(); };
            var downItem = new ToolStripMenuItem("下移 8px");
            downItem.Click += delegate { hostPrefs.yOffset += 8; SavePrefs(); LayoutOverlay(); RebuildMenu(); };
            var resetItem = new ToolStripMenuItem("重置位置");
            resetItem.Click += delegate { hostPrefs.yOffset = 0; SavePrefs(); LayoutOverlay(); RebuildMenu(); };
            nudgeMenu.DropDownItems.Add(upItem);
            nudgeMenu.DropDownItems.Add(downItem);
            nudgeMenu.DropDownItems.Add(resetItem);
            contextMenu.Items.Add(nudgeMenu);

            contextMenu.Items.Add(new ToolStripSeparator());

            for (int i = 0; i < ZoomLevels.Length; i++)
            {
                double factor = ZoomLevels[i];
                string label = Math.Abs(factor - 1.5) < 0.01 ? "1.5" : ((int)factor).ToString();
                var zItem = new ToolStripMenuItem("大小 " + label + "×");
                zItem.Checked = Math.Abs(hostPrefs.scale - factor) < 0.01;
                zItem.Click += delegate
                {
                    hostPrefs.scale = factor;
                    SavePrefs();
                    LayoutOverlay();
                    RebuildMenu();
                };
                contextMenu.Items.Add(zItem);
            }

            contextMenu.Items.Add(new ToolStripSeparator());

            var quitItem = new ToolStripMenuItem("退出 Busy Clawd for Antigravity");
            quitItem.Click += delegate { QuitAll(); };
            contextMenu.Items.Add(quitItem);
        }

        private void ShowContextMenuAtCursor()
        {
            if (contextMenu == null) return;
            menuFromOverlay = true;
            menuOpen = true;
            NativeWin32.SetForegroundWindow(Handle);
            contextMenu.Show(Cursor.Position);
        }

        private void ToggleSettings()
        {
            bool next = !settingsOpen;
            SetSettings(next);
            if (loaded && webView.CoreWebView2 != null)
            {
                try { webView.CoreWebView2.ExecuteScriptAsync("window.showSettings(" + (next ? "true" : "false") + ")"); } catch { }
            }
        }

        private void SetSettings(bool value)
        {
            if (settingsOpen == value) return;
            settingsOpen = value;
            clickThrough = !value;
            SetExStyleFlags(!value, !value);
            ApplyDwmWindowChrome(value);
            if (value)
            {
                // Ensure we have a valid host window position even if invoked from tray icon.
                if (currentWin == null)
                {
                    TargetWindow t = FindTargetWindow();
                    if (t != null) currentWin = t;
                    else if (lastKnownWin != null) currentWin = lastKnownWin;
                    else
                    {
                        Screen s = Screen.PrimaryScreen;
                        uint dpi = NativeWin32.GetDpiForWindow(Handle);
                        double sc = dpi > 0 ? dpi / 96.0 : 1.0;
                        currentWin = new TargetWindow
                        {
                            Hwnd = IntPtr.Zero,
                            Pid = 0,
                            DpiScale = sc,
                            DipFrame = new RectD(s.WorkingArea.Left / sc, s.WorkingArea.Top / sc, s.WorkingArea.Width / sc, s.WorkingArea.Height / sc)
                        };
                    }
                }
                LayoutOverlay();
                Activate();
                webView.Focus();
            }
            else
            {
                UpdateAnchor();
            }
            RebuildMenu();
        }

        private void QuitAll()
        {
            SendStdout("{\"quit\":true}");
            Application.Exit();
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (refreshTimer != null) refreshTimer.Stop();
            if (demoTimer != null) demoTimer.Stop();
            if (trayIcon != null)
            {
                trayIcon.Visible = false;
                trayIcon.Dispose();
            }
        }
    }

    internal static class Program
    {
        [STAThread]
        public static void Main(string[] args)
        {
            try
            {
                Console.InputEncoding = new UTF8Encoding(false);
                Console.OutputEncoding = new UTF8Encoding(false);
            }
            catch { }
            try { NativeWin32.SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool plugin = false;
            bool demo = false;
            bool smoke = false;
            bool testMode = false;
            string screenshot = null;
            string runtimeDir = Path.GetDirectoryName(typeof(Program).Assembly.Location);
            string dataDir = Environment.GetEnvironmentVariable("PLUGIN_DATA");

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--plugin-bridge") plugin = true;
                else if (args[i] == "--demo") demo = true;
                else if (args[i] == "--smoke-test") smoke = true;
                else if (args[i] == "--test") testMode = true;
                else if (args[i] == "--runtime" && i + 1 < args.Length) runtimeDir = args[++i];
                else if (args[i] == "--data" && i + 1 < args.Length) dataDir = args[++i];
                else if (args[i] == "--screenshot" && i + 1 < args.Length) screenshot = args[++i];
            }

            if (string.IsNullOrEmpty(dataDir))
            {
                string home = Environment.GetEnvironmentVariable("ANTIGRAVITY_HOME");
                if (string.IsNullOrEmpty(home))
                {
                    home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".gemini", "antigravity");
                }
                dataDir = Path.Combine(home, "plugin_data", "busy-clawd-for-antigravity");
            }

            if (!File.Exists(Path.Combine(runtimeDir, "index.html")))
            {
                Console.Error.WriteLine("Busy Clawd for Antigravity: missing index.html in " + runtimeDir);
                Environment.Exit(1);
            }

            Application.Run(new OverlayForm(plugin, demo, smoke, testMode, screenshot, runtimeDir, dataDir));
        }
    }
}
