<p align="center">
  <img src="docs/looks.gif" width="100%" alt="Busy Clawd for Antigravity · 戴着莫比乌斯光环的 Clawd 在键盘上敲代码，小助手分坐两边">
</p>

<p align="center">
  <strong>每个本地 Antigravity 对话一只小螃蟹。忙完了，就带着红点等你回来。</strong>
</p>

<p align="center">
  <a href="#install">安装插件</a> · <a href="#actions">动作图鉴</a> · <a href="#menu">右键菜单与权限</a> · <a href="#english">English</a> · <a href="DEVELOPMENT.md">开发指南</a>
</p>

装上 **Busy Clawd for Antigravity**，Clawd 就会坐在 macOS 版 **Antigravity Desktop** 输入框上沿。一个对话在读代码，另一个在跑命令，两只 Clawd 就各忙各的。叫来子代理时，小助手也会搬着电脑加入；设了定时等待时，它会戴上光环打盹。

![Clawd 从思考到执行命令、改代码、协同和完成的桌面浮窗演示](docs/response.gif)

**想换个角色？** 右键点桌宠，打开 **设置 → 衣柜 → 角色**，可以在 **Clawd、经典蓝云、晚霞橙云** 之间随时切换。主角和小助手还能分别换装。[看看衣柜](docs/wardrobe.png)

---

<a name="install"></a>
## 安装插件（macOS）

**环境要求：** macOS 12+，以及 **Node.js 20+**（例如通过 Homebrew 安装 `brew install node`）。

```sh
git clone https://github.com/KaguraSayuki/busy-clawd-for-antigravity
cd busy-clawd-for-antigravity
agy plugin install ./plugins/busy-clawd-for-antigravity
```

安装完成后，**开启一个新对话**（或在现有对话中触发一次模型调用），插件的 `SessionStart` 与 `PreInvocation` 钩子会自动拉起后台监听器和 macOS 悬浮窗。

- **卸载插件：** 先右键桌宠点击「退出 Busy Clawd for Antigravity」，再运行：
  ```sh
  agy plugin uninstall busy-clawd-for-antigravity
  ```
- **独立运行（不装插件）：** 在仓库根目录运行 `npm ci --ignore-scripts && npm run build && npm start`（或 `npm run demo` 查看离线演示）。
- **其他平台：** 图形化 Linux 或设置 `BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY=browser` 时自动回退到本地浏览器浮窗，也支持终端版（`node dist/cli.mjs terminal`）。暂不支持 Windows。

---

<a name="actions"></a>
## 看懂 Clawd 的动作

| 动作 | 含义 | 预览 |
| --- | --- | --- |
| 思考 / 琢磨 | 收到消息或正在思考下一步 | <img src="docs/actions/ponder.gif" width="96" alt="思考"> |
| 跑命令 | 调用 `run_command` / 终端工具 | <img src="docs/command.gif" width="96" alt="运行命令"> |
| 写代码 | 调用 `edit_file` / `write_file` 修改文件 | <img src="docs/edit.gif" width="96" alt="修改代码"> |
| 读资料 | 调用 `read_file` / `grep_search` 等读取工具 | <img src="docs/read.gif" width="96" alt="阅读"> |
| 搜网页 | 调用 `search_web` 或浏览器工具 | <img src="docs/web.gif" width="96" alt="浏览网页"> |
| 协同子代理 | `invoke_subagent` 派出子代理，最多显示 5 位小助手 | <img src="docs/agents.gif" width="128" alt="子代理协同"> |
| 压缩上下文 | 触发对话 `CHECKPOINT` 压缩 | <img src="docs/compact.gif" width="96" alt="压缩上下文"> |
| 定时打盹 | 调用 `schedule` 定时等待（佩戴莫比乌斯光环） | <img src="docs/sleep.gif" width="96" alt="定时打盹"> |
| 完成与红点 | 本轮回复完成，保留未读红点等你回来 | <img src="docs/actions/unread.gif" width="96" alt="未读红点"> |

---

<a name="menu"></a>
## 右键菜单与辅助功能权限

- **右键菜单 / 菜单栏图标：** 可调整缩放大小（1×–4×）、锁定当前会话、开关多对话并排、打开衣柜 / 团队 / 定时换装设置，或退出桌宠。
- **退出后重开：** 点击「退出」会写入 `paused` 标记，当前会话内不再自动拉起；开启新对话（触发 `SessionStart`）时会自动清除标记并恢复。
- **可选的辅助功能权限：** 未授权时桌宠按 Antigravity 窗口尺寸估算输入框位置；在系统设置 **隐私与安全性 → 辅助功能** 中勾选 **Busy Clawd for Antigravity** 后，可实时贴靠输入框上沿。定位仅读取控件类型、层级与边界，不读取任何文本内容。
- **隐私说明：** 监听器仅读取 `~/.gemini/antigravity/brain/<uuid>/.system_generated/logs/transcript.jsonl` 中的步骤类型与结构化字段，不向渲染器传递任何提示词、路径、输出内容或对话 UUID。

## 已知限制

1. **按已完成步骤更新：** Antigravity 会在每个步骤完成后追加写入 `transcript.jsonl`，因此模型长时间思考或生成期间，桌宠会保持 `ponder` / `think` 姿态直到该步骤落盘。
2. **未读红点机制：** 监听器在内存中记录「运行中被观察到完成」的对话，未读红点会在该对话收到下一条 `USER_INPUT` 或完成满 30 分钟后自动清除（最多保留 6 个未读席位）。
3. **仅支持 macOS 原生浮窗：** 本移植版不包含 Windows 悬浮窗、不提供独立宠物包（Pets），也不读写任何客户端数据库。

---

<a name="english"></a>
## English Summary

**Busy Clawd for Antigravity** ports the macOS floating pixel companion from `busy-clawd-for-codex` to the **Antigravity Desktop** app (`com.google.antigravity`).

- **Requirements:** macOS 12+ and Node.js 20+ (e.g. Homebrew).
- **Install:**
  ```sh
  git clone https://github.com/KaguraSayuki/busy-clawd-for-antigravity
  cd busy-clawd-for-antigravity
  agy plugin install ./plugins/busy-clawd-for-antigravity
  ```
- **Uninstall:** Quit the overlay from its right-click menu, then run `agy plugin uninstall busy-clawd-for-antigravity`.
- **How it works:** Plugin hooks (`SessionStart`, `PreInvocation`) launch a single detached Node watcher that polls structural step metadata from local Antigravity `transcript.jsonl` files under `~/.gemini/antigravity/brain/` and streams anonymous activity states over a private Unix socket to the native macOS WebKit overlay.
- **More details:** See [DEVELOPMENT.md](DEVELOPMENT.md).

## 致谢 / Credits

- Ported from [KaguraSayuki/busy-clawd-for-codex](https://github.com/KaguraSayuki/busy-clawd-for-codex)
- Based on **Busy Codex** by [RishiGitH](https://github.com/RishiGitH) and **Busy Clawd** by [samyin999](https://github.com/samyin999)
- Licensed under [MIT](LICENSE)
