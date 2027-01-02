# Busy Clawd for Antigravity 中文设置指南

[KaguraSayuki/busy-clawd-for-antigravity](https://github.com/KaguraSayuki/busy-clawd-for-antigravity) 是 [busy-clawd-for-codex](https://github.com/KaguraSayuki/busy-clawd-for-codex) 面向 macOS 与 Windows 版 **Antigravity Desktop**（macOS `com.google.antigravity` / `com.google.GeminiMacOS` 与 Windows `Antigravity.exe`）的移植版，像素造型与动作来自 [samyin999 的 Busy Clawd](vendor/busy-clawd/README.md)。桌面浮窗默认使用 Clawd，终端与本地浏览器回退视图使用小云。

![Clawd 的状态与光环对照](docs/halo-states.png)

> 注：左侧与中间为正常工作与思考状态；仅在调用 `schedule` 定时等待时，头顶显示扁平银灰色莫比乌斯光环。

## 安装

- **macOS**：需要 **macOS 12+** 和 **Node.js 20+**（例如通过 Homebrew 安装 `brew install node`，也支持 NVM / Volta / fnm / mise / asdf）。macOS 版 Antigravity 应用本身不内置 Node，启动脚本会依次查找 `/opt/homebrew/bin/node`、`/usr/local/bin/node`、`/usr/bin/node`、`PATH` 以及常见版本管理器目录。仓库已预编译 Apple Silicon 与 Intel 双架构的 macOS 浮窗程序，安装插件时无需 Xcode 或 npm。
- **Windows**：需要 **Windows 10 (1607+) / Windows 11 (x64)** 与 **Microsoft Edge WebView2 Runtime**（Windows 11 和 Edge 均自带）。仓库已预编译原生透明浮窗程序 `BusyClawdForAntigravity.exe` 与快速钩子启动器 `hook.exe`；启动器优先查找系统 Node.js 20+（含 `PATH`、Volta、fnm、mise、NVM），未找到时回退复用 Antigravity 内置 Electron Node 运行时（`ELECTRON_RUN_AS_NODE=1`，也支持 `BUSY_CLAWD_NODE`），无需额外安装 Visual Studio；插件后台若在初始化阶段缺少 WebView2 Runtime 会自动回退到浏览器视图（独立命令行模式请显式设置 `BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY=browser`）。Windows 版通过 UI Automation 实时定位输入框，无需单独授予系统辅助功能权限，系统托盘图标和右键菜单还提供垂直位置微调（DIP）与「切到其他窗口时保持显示」选项。

```sh
git clone https://github.com/KaguraSayuki/busy-clawd-for-antigravity
cd busy-clawd-for-antigravity
agy plugin install ./plugins/busy-clawd-for-antigravity
```

`agy plugin install` 仅支持本地目录安装，插件会被复制到 `~/.gemini/config/plugins/busy-clawd-for-antigravity`。运行 `agy plugin list` 可确认 `busy-clawd-for-antigravity` 已处于 `enabled` 状态。

安装完成后，开启一个新对话即可通过 `SessionStart` / `PreInvocation` 钩子自动启动浮窗；若新对话未自动拉起，重启一次 Antigravity 即可加载新插件钩子。

### 更新、停用与卸载

- **更新：** 先在右键菜单点击「退出 Busy Clawd for Antigravity」，在仓库目录运行 `git pull`，然后执行：
  ```sh
  agy plugin uninstall busy-clawd-for-antigravity
  agy plugin install ./plugins/busy-clawd-for-antigravity
  ```
- **长期停用 / 重新启用：**
  ```sh
  agy plugin disable busy-clawd-for-antigravity
  agy plugin enable busy-clawd-for-antigravity
  ```
- **卸载：** 先右键退出浮窗，再运行 `agy plugin uninstall busy-clawd-for-antigravity`。

## 使用

桌宠默认沿 Antigravity 输入框上沿排列。主 Clawd 靠右，多个主角从两端向内分布，子代理小助手坐在对应主角两侧。问答卡（`ask_question`）出现时，桌宠会抬升到卡片上方。点按 Clawd 或小助手可以挥手打招呼，右键或点按顶部菜单栏图标打开菜单。

### 右键与菜单栏菜单

- **设置… / 关闭设置**：打开或关闭内置设置面板。
- **每个并行对话一只主 Clawd**：默认开启，可在菜单或「设置 → 动作」切换。每个活跃的本地对话对应一只主角；已完成但未读的对话会保留一只带红点的主角（最多保留最近 6 个），在 Antigravity 更新该对话的已读时间后自动撤下，手动将对话标为未读时红点也会重新出现。关闭后回到单一对话模式。
- **锁定当前会话**：只跟随当前选中的对话，不被其他并行对话抢占焦点。
- **输入框上沿 · 状态**：显示当前定位模式（`实时贴靠` / `保持上次实测位置` / `已隐藏` / `等待授权` / `未找到输入框` / `按窗口估算`）。
- **实时跟随输入框**：默认开启。授权后实时查询 Antigravity 输入框边界；未授权或找不到控件边界时自动回退到窗口估算。
- **估算布局 · 右侧分栏 / 双排输入框**：在窗口估算模式下，手动适配右侧分栏或双排展开的输入框高度。
- **大小 1×、1.5×、2×、3×、4×**：调整绘制倍率，空间不足时自动缩小。
- **退出 Busy Clawd for Antigravity**：退出浮窗与后台监听器，并在数据目录写入 `paused` 标记。当前会话后续模型调用不会重新拉起它，直到下一次新对话触发 `SessionStart` 才清除标记并恢复。

### 辅助功能权限（可选，仅 macOS）

不授予辅助功能权限也能正常使用（按窗口尺寸估算贴靠位置）。如需精确跟随输入框上沿，请手动为已安装路径下的应用授权：

`~/.gemini/config/plugins/busy-clawd-for-antigravity/runtime/Busy Clawd for Antigravity.app`

- **macOS 27.3 及以上：** 在桌宠菜单点击「仅请求 Antigravity 定位权限…」，前往 **System Settings → Privacy & Security → System & App Protection Override** 为 **Busy Clawd for Antigravity** 选择 Antigravity。也可点「在访达中显示 Busy Clawd for Antigravity」定位当前运行的应用。
- **旧版 macOS：** 在菜单点击「授权辅助功能…」，前往 **系统设置 → 隐私与安全性 → 辅助功能** 勾选 **Busy Clawd for Antigravity**。

权限始终由用户手动授予，无需录屏权限。更新或重装插件后，若系统提示权限变化，请重新勾选当前版本。

### 设置面板

- **衣柜**：可在 **Clawd、经典蓝云、晚霞橙云** 之间切换角色。Clawd 内置 59 顶帽子、55 套服装、38 件配饰与 23 套团队装扮，可分别装扮主角与五位小助手。
- **团队 / 收藏 / 定时换装**：一键套用预设团队、保存当前六人穿搭，或按本地时间与星期自动换装。
- **动作**：调节动画模式（跟随系统 / 始终播放 / 静止）、小助手显示上限（0–5）、并行对话开关、「为定时等待中的主 Clawd 显示莫比乌斯光环」开关，以及各项细粒度动画开关（例如 **用量耗尽 → 坐在吧台旁** 默认关闭）。
- **显示范围**：仅在当前桌面空间中 Antigravity 处于前台时显示。切到其他应用、切换桌面空间或最小化窗口时自动收起，菜单栏图标保持可见。

## 事件与动作对照

| Antigravity 日志事件 / 工具 | 桌宠动作 | 说明 |
| --- | --- | --- |
| `USER_INPUT` | 开始思考（`ponder`） | 开启新一轮，清空旧未读红点与临时状态 |
| `run_command` / `call_mcp_tool` / `manage_task` / 其他工具 | 运行命令（`command`）+ 失败/盾牌/重试反应 | `GENERIC` 返回后保持约 1.8 秒转入继续思考；非零退出码触发飞红叉（`oops`），连续/重复失败举 Esc 盾（`shield`），同轮相同命令重试成功撒彩纸（`fixed`） |
| `read_file` / `view_file` / `list_dir` / `grep_search` / `find_by_name` / `read_url_content` 等 | 读取与查找（`read`） | 含 `read_*`、`view_*`、`list_*`、`get_*`、`find_*`、`grep_*`、`search_*` |
| `edit_file` / `write_file` / `replace_file_content` / `multi_replace_file_content` / `write_to_file` | 编辑文件（`code`） | 同一轮同时调用多工具时按优先级展示；携带 `ArtifactMetadata` 时附加「生成报告工件（`artifact`）」反应 |
| `search_web` / 浏览器工具（名称含 `browser`） | 浏览网页（`web`） | 搜索与网页操作 |
| `invoke_subagent` / `send_message` / `manage_subagents` / `define_subagent` / `run_workflow` / `swarm` | 协调子代理（`team`） | `send_message` 目标为 UUID 时附带纸飞机或屏幕通话；调用 `image-generator` 附加「AI 画板作画（`easel`）」；调用 `browser` 或收到 `BROWSER_HOST_FACTS` 附加「浏览器取景快门（`shutter`）」 |
| `ask_question` | 保持思考并抬升位置 | 预留问答卡高度，下一条结果或用户输入后恢复 |
| `exit_plan_mode` | 出规划蓝图（`blueprint`） | 退出 Plan Mode 交出方案时，在绘图桌上展开蓝图、盖绿勾并卷起 |
| `enter_plan_mode` / `[plan review]` / `[plan review due]` | 规划复审（`review`） | 退回规划模型复审时，拿放大镜巡检蓝图节点并标出修订 |
| `update_steps`（已完成数增加且步骤数 ≥ 2） | 推进清单打勾（`checklist`） | 在剪贴板上勾选进度条（4 秒防抖，全部完成时立即播放） |
| `update_focus` | 不切换姿态 | 仅维持当前思考状态 |
| `schedule`（`DurationSeconds` 为 5 秒至 12 小时） | 定时打盹（`sleep`） | 头顶亮起扁平银灰色莫比乌斯环；新消息、定时触发、中断、出错或新工作会提前唤醒 |
| 无工具调用的 `PLANNER_RESPONSE` | 本轮结束（`done`） | 庆祝约 4.4 秒后回到待机或保留未读红点 |
| `run_command` 后台任务（`task-N`）与 `SYSTEM_MESSAGE` 完成回执 | 小终端运行 / 绿勾 / 红叉 + 迷你命令反应 | 后台命令启动亮小终端；按 `task-N` 追踪完成退出码，全部成功亮绿勾，失败亮红叉并触发迷你版 `oops`/`shield`/`fixed` |
| 子代理目录（第 0 步 `SYSTEM_MESSAGE` 含 `sender=<父UUID>`） | 小助手入座 / 嵌套小助手 | 最多 5 位入座，更多以主屏彩条表示；子代理的子代理坐在上级电脑上 |
| 活跃期收到 `SYSTEM_MESSAGE`（`sender=<子代理UUID>`） | 收到来信 | 信封从屏幕递出 |
| `CHECKPOINT` | 压缩上下文（`compact` + `summary`） | 书本装订压机拉杆折纸并盖绿勾（约 4 秒） |
| `PLANNER_RESPONSE`（`status: "CANCELED"`） | 本轮被中断（`pause`） | 停在当前画面约 15 秒；子代理取消则合上电脑离开 |
| `ERROR_MESSAGE`（`RESOURCE_EXHAUSTED` / `quota` / `rate limit` / `429`） | 用量受限（`spent`） | 趴键盘 / 热可可 / 吧台动画 |
| `ERROR_MESSAGE`（`attempt N` / `503` / `No capacity` / `Unavailable` / `tls` / `timeout`） | 连接重试（`stuck`） | 信号闪烁，保持活跃等待重试 |
| 其他 `ERROR_MESSAGE` | 连接或任务出错（`lost`） | 主角亮红叉；子代理报错则小屏冒烟后离开 |

<a name="数据范围"></a>
## 数据范围

- **钩子行为**：`SessionStart` 与 `PreInvocation` 两条命令钩子同步执行但保持极快返回。`PreInvocation` 触发时，若 `paused` 存在或 `crew.pid` 指向的后台进程仍在运行，shell 快捷路径会直接输出 `{}` 并退出，不启动 Node。钩子**绝不读取 stdin**（其中包含用户输入）。
- **读取的日志文件**：监听器以约 350 毫秒间隔轮询、约 1.75 秒扫描一次本地日志目录：
  - `~/.gemini/antigravity/brain/<uuid>/.system_generated/logs/transcript.jsonl`
  - 若存在则同时扫描 `~/.gemini/antigravity-ide/brain/` 与 `~/.gemini/antigravity-cli/brain/`
  - 设置 `ANTIGRAVITY_HOME` 时改为仅扫描 `$ANTIGRAVITY_HOME/brain/`
- **已读回执（只读）**：并行模式下，监听器还会只读检查同级目录 `~/.gemini/antigravity/annotations/<uuid>.pbtxt`（单文件上限 64 KiB，按 `mtime` / `size` 缓存，单对话每 700 毫秒最多检查一次），仅通过正则提取 `last_user_view_time`、`marked_as_unread` 与 `archived`，**忽略对话标题及其他字段**，也不写入或修改任何注释文件。已归档（`archived: true`）的对话会立即撤下红点。数据目录中的空文件 `parallel-since` 以修改时间记录首次启用时刻，使重启后可恢复最近 12 小时内未读的对话，同时避免导入历史积压对话。若某对话尚无对应 `.pbtxt` 文件，则回退为仅在当前运行期观察到工作完成后显示红点。
- **扫描边界与隐私**：最多追踪最近 48 份日志，单文件仅读取末尾 512 KiB（首次启动及每约 10 秒向前回溯 12 小时，对超过 10 分钟的旧日志仅检查末尾 64 KiB 以恢复未到期的定时打盹与最近完成的未读对话）。原始 `transcript.jsonl` 包含提示词、源码和命令输出，所有解析均在本机完成：代码仅解析步骤类型、状态、时间戳、`step_index`、工具名、退出码、是否携带 `ArtifactMetadata`、`update_steps` 完成计数、`manage_task` 动作与任务编号以及 `invoke_subagent.TypeName`，并在本地对 `run_command.CommandLine` 做只读词法解析（绝不执行）；重试识别仅在内存中对规范化命令计算 SHA-256 哈希；仅对消息头中 `sender=<uuid>`、子代理 `conversationId`、后台任务 `task-N` 结构化退出码及错误类型做正则匹配。**不向浮窗传递任何提示词、标题、命令文本、代码、路径、输出内容或对话 UUID**，小助手仅使用进程内递增数字编号。
- **外部 CLI Agent 迷你外援（只读）**：仅在检测到活跃的外部 CLI Agent 工作命令期间才会启用——对 Codex CLI（`$CODEX_HOME`，默认 `~/.codex`）、Claude Code（`$CLAUDE_CONFIG_DIR`，默认 `~/.claude`）、Grok Build（`$GROK_HOME`，默认 `~/.grok`）与 DeepSeek Harness（`$DSH_HOME`，默认 `~/.dsh` 未压缩 JSONL）只读扫描对应本地 JSONL（跳过符号链接与 Windows junction，排除桌面端/侧链与子代理日志，采用首行缓存与增量读取以降低 CPU/I/O 开销）同步迷你小伙伴的粗粒度姿态；对 OpenCode（`opencode run`）、Aider（`aider -m`）、Copilot CLI（`copilot -p`）以及压缩/无日志会话则零磁盘扫描保持 `ponder`。不向浮窗传递任何会话 ID、提示词或原始日志文本。本轮结束后若仍有后台任务运行，主角会在小终端旁打盹等待（不显示定时光环）；调用 `manage_task` 检查进度会触发「探头偷看」；可直接归因的零退出会触发「贴贴」交回动画。
- **进程通信与本地状态**：
  - 后台监听器与原生浮窗之间：macOS 通过 `/private/tmp/busy-clawd-for-antigravity.XXXXXX/crew` 一次性私有 Unix 套接字通信，Windows 通过匿名 stdin/stdout 管道通信，原生浮窗模式不监听任何 TCP 端口（Linux 浏览器模式或 Windows 插件 WebView2 不可用回退时，仅在 `127.0.0.1` 随机端口和随机路径前缀下提供服务）。
  - 运行状态保存在 `~/.gemini/antigravity/plugin_data/busy-clawd-for-antigravity/`（或 `PLUGIN_DATA`），含 `crew.pid`、`paused`、`parallel-since` 和 `crew.json`（只记录 `pid`、`display`、`act`、`agents`、`drawn`、`mains`、`halos`、`sleeping`、`unread`、`placement`，不写入对话 ID、文本或坐标）；Windows 版额外在该目录保存本地偏好 `win-prefs.json` 与 WebView2 运行数据目录 `webview2/`（测试/冒烟模式使用退出即清理的临时目录，不读写用户偏好）。
  - macOS 版衣柜、角色、倍率与布局偏好保存在 `UserDefaults`（域 `io.github.kagurasayuki.busy-clawd-for-antigravity`）。
- **定位权限边界**：定位探针仅针对前台 Antigravity 窗口（macOS 启用 Electron 的 `AXManualAccessibility`，Windows 使用 UI Automation），只查询控件角色、层级与屏幕边界；不读取输入框文本、选区或窗口标题，不截屏，不模拟任何键鼠输入。
- **生命周期与超时**：
  - 结束动画保留约 4.4 秒，用量受限动画保留约 12 秒。
  - 普通子代理静默约 2 分钟后退出；存在未结束工具调用或后台任务时最长保留 30 分钟；定时打盹最长支持 12 小时。
  - 连续 30 分钟没有任何活跃/未读席位且未处于定时打盹时，后台监听器自动退出，下次模型调用时自动拉起。

## 已知限制

1. **按已完成步骤刷新**：Antigravity 会在每个步骤完成后追加写入 `transcript.jsonl`，因此单次长时间思考或文本生成期间，桌宠会停留在 `ponder` / `think` 姿态直到该步骤落盘。
2. **停留在当前对话时的红点刷新时机**：实测 Antigravity 在切换进入对话时刷新 `annotations/<uuid>.pbtxt` 的 `last_user_view_time`，但若你一直停留在同一个对话窗口未切走，该时间戳不会随新回复持续推进；因此当前正在浏览的对话完成后若出现红点，切出再切回该对话（或继续发下一条消息）即可清除。
3. **未授权时的位置估算**：问答卡与默认窗口估算沿用通用居中输入框几何参数；非标准侧栏宽度、多行输入或缩放比例下可能存在偏移，建议开启辅助功能权限获得实时贴靠。
4. **平台范围**：支持 macOS 与 Windows 原生浮窗（以及 Linux 浏览器回退与终端模式），不包含独立宠物包，也不追踪无本地 `transcript.jsonl` 的云端/远端会话。

## 从本地源码更新

在仓库根目录执行以下命令重新构建、校验并覆盖安装插件（修改版本时请同步更新 `package.json` 与 `plugins/busy-clawd-for-antigravity/plugin.json`）：

```sh
npm ci --ignore-scripts
npm run build
sh scripts/build-mac.sh
npm run check
npm test
node scripts/plugin-check.mjs
agy plugin validate plugins/busy-clawd-for-antigravity --strict
```

更新前请先退出当前运行的浮窗，再重新安装：

```sh
agy plugin uninstall busy-clawd-for-antigravity
agy plugin install ./plugins/busy-clawd-for-antigravity
```
