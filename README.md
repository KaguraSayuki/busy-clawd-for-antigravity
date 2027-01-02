<p align="center">
  <img src="docs/cover.gif" width="100%" alt="Busy Clawd for Antigravity · Clawd 在键盘上敲代码，小助手分坐两边">
</p>

<p align="center">
  <strong>每个本地对话一只小螃蟹。忙完了，就带着红点等你回来。</strong>
</p>

<p align="center">
  <a href="#install">安装</a> · <a href="#actions">动作图鉴</a> · <a href="DESKTOP.zh-CN.md">中文设置指南</a> · <a href="ADVANCED.md">English guide</a>
</p>

装上 **Busy Clawd for Antigravity**，Clawd 就会坐在 macOS 与 Windows 版 **Antigravity Desktop** 输入框上沿。一个对话在读代码，另一个在跑命令，两只 Clawd 就各忙各的。叫来子代理时，小助手也会搬着电脑加入；设了定时等待时，它会戴上银灰光环打盹。忙完后带着红点等你回来，全部清空后，桌边留下一只待机的 Clawd。

![Clawd 从思考到执行命令、改代码、协同和完成的桌面浮窗演示](docs/turn.gif)

**想换个角色？** 右键点桌宠，打开 **设置 → 衣柜 → 角色**，可以在 **Clawd、经典蓝云、晚霞橙云** 之间随时切换。主角和小助手还能分别换装。[看看衣柜](docs/settings.png)

<a name="actions"></a>
## 看懂 Clawd 的动作

### 从收到消息到写完

<table>
<tr>
<td align="center" width="33%"><img src="docs/actions/ponder.gif" alt="开始思考" width="100%"><br><b>开始思考</b><br>站着冒出气泡，正在琢磨新消息。</td>
<td align="center" width="33%"><img src="docs/command.gif" alt="运行命令" width="100%"><br><b>运行命令</b><br>跳上大键盘，终端开始滚动。</td>
<td align="center" width="33%"><img src="docs/read.gif" alt="读取与查找" width="100%"><br><b>读取与查找</b><br>高亮逐行移动，正在看文件或搜索结果。</td>
</tr>
<tr>
<td align="center"><img src="docs/edit.gif" alt="编辑文件" width="100%"><br><b>编辑文件</b><br>红行删去，绿行写入，正在改文件。</td>
<td align="center"><img src="docs/web.gif" alt="浏览网页" width="100%"><br><b>浏览网页</b><br>页面滚动，正在搜索或浏览网页。</td>
<td align="center"><img src="docs/actions/think.gif" alt="继续思考" width="100%"><br><b>继续思考</b><br>留在电脑前，结合刚才的结果继续想。</td>
</tr>
<tr>
<td align="center"><img src="docs/press-compact.gif" alt="压缩上下文" width="100%"><br><b>压缩上下文</b><br>拉下压杆，把长纸带折成摘要，完成时打勾。</td>
<td align="center"><img src="docs/done.gif" alt="本轮结束" width="100%"><br><b>本轮结束</b><br>跳起来庆祝。具体结果请看回复。</td>
<td align="center"></td>
</tr>
</table>

### 一条命令没跑通时

<table>
<tr>
<td align="center" width="33%"><img src="docs/actions/oops.gif" alt="命令失败" width="100%"><br><b>命令失败</b><br>红叉从屏幕旋转飞出，砸扁小螃蟹，再弹到键盘上。</td>
<td align="center" width="33%"><img src="docs/actions/shield.gif" alt="又失败了" width="100%"><br><b>又失败了</b><br>这次它举起 Esc 键，把红叉弹回屏幕。</td>
<td align="center" width="33%"><img src="docs/actions/fixed.gif" alt="重试成功" width="100%"><br><b>重试成功</b><br>屏幕亮起绿勾，Clawd 跳起来撒彩纸。</td>
</tr>
</table>

前台命令和后台小终端都能触发这组动作。连续失败或同一条命令再次失败时，Clawd 会举起 Esc；同一轮内重试相同命令并通过时撒彩纸庆祝。命令内容只在内存里做哈希比对，绝不传给浮窗或写入磁盘。

### Antigravity 专属动作

<table>
<tr>
<td align="center" width="33%"><img src="docs/actions/blueprint.gif" alt="出规划蓝图" width="100%"><br><b>出规划蓝图</b><br>退出 Plan Mode（<code>exit_plan_mode</code>）交出方案时，展开蓝图盖下绿勾并卷起归档。</td>
<td align="center" width="33%"><img src="docs/actions/review.gif" alt="规划复审" width="100%"><br><b>规划复审</b><br>回到 Plan Mode（<code>enter_plan_mode</code>）或触发 <code>[plan review]</code> 时，拿起放大镜复核方案。</td>
<td align="center" width="33%"><img src="docs/actions/checklist.gif" alt="推进清单打勾" width="100%"><br><b>推进清单打勾</b><br>调用 <code>update_steps</code> 推进已完成步骤时，在剪贴板上打勾并拉长进度条。</td>
</tr>
<tr>
<td align="center"><img src="docs/actions/artifact.gif" alt="生成报告工件" width="100%"><br><b>生成报告工件</b><br>写入带 <code>ArtifactMetadata</code> 的报告或计划工件时，翻开带图表的精装卡片。</td>
<td align="center"><img src="docs/actions/easel.gif" alt="AI 画板作画" width="100%"><br><b>AI 画板作画</b><br>调用 <code>image-generator</code> 子代理生图时，支起画架挥笔绘出风景画。</td>
<td align="center"><img src="docs/actions/shutter.gif" alt="浏览器取景快门" width="100%"><br><b>浏览器取景快门</b><br>调用 <code>browser</code> 子代理或收到页面截图回执时，闪灯快门并滑出拍立得验证卡。</td>
</tr>
<tr>
<td align="center"><img src="docs/actions/peek.gif" alt="探头偷看屏幕" width="100%"><br><b>探头偷看屏幕</b><br>调用 <code>manage_task</code> 检查运行中的后台任务进度时，探头偷看小伙伴屏幕，被抓包后缩回吹口哨。</td>
<td align="center"><img src="docs/actions/nuzzle.gif" alt="外援交回贴贴" width="100%"><br><b>外援交回贴贴</b><br>外部 CLI Agent 确认成功退出并交回结果时，和迷你小伙伴脸贴脸摇晃并飘起像素爱心。</td>
<td align="center"></td>
</tr>
</table>

外部 CLI Agent（Codex CLI、Claude Code、Grok Build、`dsh` / DeepSeek Harness 支持实时同步姿态；OpenCode、Aider、Copilot CLI 支持零磁盘扫描的轻量外援）执行任务时，原生浮窗会在主角身旁显示一只小伙伴。检查后台任务进度（`manage_task`）时，主 Clawd 会探头偷看对方屏幕；能确认该命令成功退出时，Clawd 会和它贴贴约 4 秒。

### 并行对话与定时等待

<table>
<tr>
<td align="center" width="33%"><img src="docs/actions/parallel.gif" alt="并行对话" width="100%"><br><b>并行对话</b><br>每个正在工作的本地对话各有一只主角。</td>
<td align="center" width="33%"><img src="docs/actions/nap-timer.gif" alt="定时打盹" width="100%"><br><b>定时打盹</b><br>调用 <code>schedule</code> 等待时戴扁平银灰光环，飘出 Z，到点就醒。</td>
<td align="center" width="33%"><img src="docs/actions/unread.gif" alt="有未读回复" width="100%"><br><b>有未读回复</b><br>切去读完或归档对应对话后，红点随已读时间自动消失。</td>
</tr>
<tr>
<td align="center"><img src="docs/idle.gif" alt="空闲待机" width="100%"><br><b>空闲待机</b><br>暂时没活儿，偶尔会有蝴蝶来访。</td>
<td align="center"><img src="docs/sleep.gif" alt="犯困打盹" width="100%"><br><b>犯困打盹</b><br>闲久了闭眼休息，等新任务叫醒它。</td>
<td align="center"></td>
</tr>
</table>

本轮结束后，如果仍有后台任务在运行，Clawd 会在小终端旁打盹，不显示定时光环。收到新提示后会醒来，后台任务仍会继续。

在桌面浮窗里，本轮结束且没有待处理的后台任务时，Clawd 通常会先庆祝约 4.4 秒，并留下未读红点。监听器只读查询本机 Antigravity 的已读与归档状态（`annotations/<uuid>.pbtxt` 中的 `last_user_view_time`、`marked_as_unread` 与 `archived`）：切去读完或归档对应对话后红点自动撤下，手动标记未读时红点也会重新出现（最多同时保留 6 个最近完成的未读对话；重启监听器时可恢复最近 12 小时内且晚于首次启用标记的未读提醒，不会重播庆祝）。如果对话完成时你一直停留在同一个对话窗口未切走，Antigravity 不会持续刷新 `last_user_view_time`，切出再切回该对话（或发送下一条消息）即可消除红点。所有工作结束且全部已读后，桌边留一只 Clawd 待机。

开启光环时，对话调用 `schedule` 进入 5 秒至 12 小时的定时等待，Clawd 头顶会亮起扁平银灰色莫比乌斯环并闭眼打盹。收到新消息、定时触发、中断、出错或开始新工作都会让它提前醒来。[查看状态静态对照](docs/halo-states.png)（本移植版仅在定时等待时显示银灰光环）。

<details>
<summary><b>小助手、消息和后台命令 · 9 种动作</b></summary>

<table>
<tr>
<td align="center" width="33%"><img src="docs/actions/team.gif" alt="子代理开工" width="100%"><br><b>子代理开工</b><br>小助手带着电脑入座，各忙各的。</td>
<td align="center" width="33%"><img src="docs/actions/nested.gif" alt="助手也有助手" width="100%"><br><b>助手也有助手</b><br>更小的一只趴在它上级的电脑上。</td>
<td align="center" width="33%"><img src="docs/actions/bars.gif" alt="任务多于座位" width="100%"><br><b>任务多于座位</b><br>主屏上的彩条也会显示没坐到桌边的助手。</td>
</tr>
<tr>
<td align="center"><img src="docs/actions/plane.gif" alt="传纸飞机" width="100%"><br><b>传纸飞机</b><br>向子代理调用 <code>send_message</code> 发消息。</td>
<td align="center"><img src="docs/actions/call.gif" alt="屏幕通话" width="100%"><br><b>屏幕通话</b><br>给子代理发消息时，也可能用这套动作。</td>
<td align="center"><img src="docs/actions/letter.gif" alt="收到来信" width="100%"><br><b>收到来信</b><br>活跃期间收到子代理消息时，信封从屏幕递出。</td>
</tr>
<tr>
<td align="center"><img src="docs/actions/failed.gif" alt="助手执行失败" width="100%"><br><b>助手执行失败</b><br>子代理报错时小屏亮红叉、冒烟并合上电脑。</td>
<td align="center"><img src="docs/actions/stopped.gif" alt="助手被停止" width="100%"><br><b>助手被停止</b><br>子代理被取消时屏幕熄灭，合上电脑离开。</td>
<td align="center"><img src="docs/actions/background.gif" alt="后台命令" width="100%"><br><b>后台命令</b><br>后台任务亮起小终端；全部完成亮绿勾，失败亮红叉。</td>
</tr>
</table>

每组最多展示五只小助手，超出的数量以主屏彩条表示。彩条随助手工作时间增长，不能用来估算完成百分比。

`send_message` 目标为子代理 UUID 时触发纸飞机或屏幕通话；对话活跃期间收到子代理的 `SYSTEM_MESSAGE` 时递出信封。`run_command` 转入后台并返回 `task-N` 编号后，小终端持续亮起，直到对应 `SYSTEM_MESSAGE` 返回退出码——全部成功亮起绿勾（若为重试通过还会撒彩纸），失败亮起红叉并触发迷你版命令反应动画。普通小助手在静默约 2 分钟后离开（有未完成工具调用时最长保留 30 分钟）。

</details>

<details>
<summary><b>中断、重试和用量限制 · 6 种动作</b></summary>

<table>
<tr>
<td align="center" width="33%"><img src="docs/actions/pause.gif" alt="本轮被中断" width="100%"><br><b>本轮被中断</b><br>停下手里的动作，保留刚才的画面。</td>
<td align="center" width="33%"><img src="docs/actions/stuck.gif" alt="连接重试" width="100%"><br><b>连接重试</b><br>信号反复闪动，表示遇到 503 或瞬时错误正在重试。</td>
<td align="center" width="33%"><img src="docs/actions/lost.gif" alt="连接或任务出错" width="100%"><br><b>连接或任务出错</b><br>信号暗下并留着红叉。具体原因看对话。</td>
</tr>
<tr>
<td align="center"><img src="docs/actions/slump.gif" alt="用量受限" width="100%"><br><b>用量受限</b><br>趴在键盘上睡着，屏幕上写满了 Z。</td>
<td align="center"><img src="docs/actions/nightcap.gif" alt="戴睡帽喝热饮" width="100%"><br><b>戴睡帽喝热饮</b><br>用量受限时，Clawd 也可能端起一杯可可。</td>
<td align="center"><img src="docs/actions/bar.gif" alt="和小助手歇一会儿" width="100%"><br><b>和小助手歇一会儿</b><br>在动作设置里可选的另一种用量受限动画。</td>
</tr>
</table>

后三种是同一类用量提示（`RESOURCE_EXHAUSTED` / 429 / quota / rate limit）的不同动画。吧台场景默认关闭，可在 **设置 → 动作 → 用量耗尽** 中勾选「坐在吧台旁」。用量限制和恢复时间以客户端提示为准。

</details>

<details>
<summary><b>出场、互动和换装 · 3 种动作</b></summary>

<table>
<tr>
<td align="center" width="33%"><img src="docs/actions/arrival.gif" alt="出场" width="100%"><br><b>出场</b><br>桌宠启动时，可能从输入框下方爬上来。</td>
<td align="center" width="33%"><img src="docs/actions/click.gif" alt="挥手打招呼" width="100%"><br><b>挥手打招呼</b><br>点一下就会回应，定时等待仍会继续。</td>
<td align="center" width="33%"><img src="docs/crew.gif" alt="更换装扮" width="100%"><br><b>更换装扮</b><br>在衣柜选一套服饰，或按时间表自动换装。</td>
</tr>
</table>

</details>

动图用模拟事件和桌宠自己的绘制代码生成。实际动作由[本地会话事件](src/events.ts)、衣柜和动作设置决定。多个事件紧接着发生时，短动作可能被后续工作打断。右键菜单提供 **1×、1.5×、2×、3× 和 4×**，空间不足时自动缩小。切到其他应用或切换桌面空间时浮窗会收起。

<a name="install"></a>
## 安装

- **macOS**：需要 **macOS 12+** 和 **Node.js 20+**（例如 `brew install node`；macOS 版 Antigravity 不自带 Node）。仓库已内置 Apple Silicon 和 Intel 双架构的 macOS 浮窗程序，无需安装 Xcode。
- **Windows**：需要 **Windows 10 (1607+) / Windows 11 (x64)** 和 **Microsoft Edge WebView2 Runtime**（Windows 11 / Edge 已自带）。仓库已内置原生透明浮窗程序与钩子启动器，优先使用系统 Node.js 20+，未安装时自动回退至 Antigravity 内置 Electron Node 运行时（`ELECTRON_RUN_AS_NODE=1`），无需安装 Visual Studio；插件后台在缺少 WebView2 Runtime 时会自动回退到浏览器视图。
- 仓库内置的 macOS / Windows 程序均由 GitHub Actions 从源码构建，并附带构建来源证明，可用 `gh attestation verify <文件路径> --repo KaguraSayuki/busy-clawd-for-antigravity` 校验（详见 [ADVANCED.md](ADVANCED.md)）。

```sh
git clone https://github.com/KaguraSayuki/busy-clawd-for-antigravity
cd busy-clawd-for-antigravity
agy plugin install ./plugins/busy-clawd-for-antigravity
```

1. 插件会安装到 `~/.gemini/config/plugins/busy-clawd-for-antigravity`，内置 [SessionStart 与 PreInvocation 两条钩子](plugins/busy-clawd-for-antigravity/hooks.json)。
2. 回到 Antigravity 开启一个新对话，桌宠会自动启动（如果新对话未拉起，重启一次 Antigravity 即可加载新钩子）。
3. 想试试小助手，可以让 Antigravity 派两个子代理分别阅读 `README.md` 和 `tests/` 目录。

插件读取 `~/.gemini/antigravity/brain/` 下的本地对话记录（同时兼容 `antigravity-ide` 与 `antigravity-cli`），并在并行模式下只读查询 `annotations/` 中的已读时间与未读标记。原始记录可能包含提示词、源码和命令输出；解析全程在本地完成，不向浮窗传递任何正文、标题、路径或对话 ID。macOS 上可选的辅助功能权限仅用于精确贴靠输入框（Windows 通过 UI Automation 自动贴靠，无需额外授权），详见[数据范围](DESKTOP.zh-CN.md#数据范围)。

<details>
<summary>更新、停用与卸载</summary>

更新前先在桌宠右键菜单点击「退出 Busy Clawd for Antigravity」，再拉取最新代码并重装：

```sh
git pull
agy plugin uninstall busy-clawd-for-antigravity
agy plugin install ./plugins/busy-clawd-for-antigravity
```

临时停用与重新启用（无需卸载）：

```sh
agy plugin disable busy-clawd-for-antigravity
agy plugin enable busy-clawd-for-antigravity
```

卸载：先在右键菜单退出浮窗，再运行 `agy plugin uninstall busy-clawd-for-antigravity`。详见[中文设置指南](DESKTOP.zh-CN.md)。

</details>

<details>
<summary>也可以让 Antigravity 帮忙安装</summary>

```text
Clone https://github.com/KaguraSayuki/busy-clawd-for-antigravity and install the plugin from ./plugins/busy-clawd-for-antigravity using `agy plugin install`.
Verify it is enabled with `agy plugin list`.
Do not grant macOS Accessibility permissions for me.
```

</details>

图形化 Linux 或设置 `BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY=browser` 时使用浏览器里的小云，需要 Node.js 20+。终端版也保留小云。[其他平台与开发说明](ADVANCED.md)

## 来源与许可

[KaguraSayuki](https://github.com/KaguraSayuki) 将 [busy-clawd-for-codex](https://github.com/KaguraSayuki/busy-clawd-for-codex) 移植至 Antigravity Desktop 并独立维护，原项目基于 [RishiGitH / Busy Codex](https://github.com/RishiGitH/busy-codex) 继续开发。

小螃蟹 Clawd 由 [Sam McAllister](https://smca.io/) 创作。它在本项目中的像素造型、动作和衣柜来自 [samyin999 / Busy Clawd](https://github.com/samyin999/busy-clawd)。感谢 [azidancorp](https://github.com/azidancorp/busy-clawd) 的终端改进和 [sgvirtzman-ux](https://github.com/sgvirtzman-ux/busy-clawd) 的动作贡献。小云角色由 RishiGitH 提供。

本项目按 [MIT 许可证](LICENSE) 发布，保留[原始渲染器的许可](vendor/busy-clawd/LICENSE)和[来源记录](vendor/busy-clawd/README.md)。这是独立社区项目，与 Google、OpenAI 和 Anthropic 无官方关联。
