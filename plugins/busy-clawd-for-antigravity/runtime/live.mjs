// src/plugin.ts
import { spawn } from "node:child_process";
import { existsSync, mkdirSync as mkdirSync2, mkdtempSync, readFileSync as readFileSync2, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync as writeFileSync2 } from "node:fs";
import { createServer as createServer2 } from "node:net";
import { homedir as homedir3 } from "node:os";
import { dirname as dirname3, join as join6, resolve as resolve3 } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

// src/events.ts
import { closeSync as closeSync4, fstatSync as fstatSync4, readSync as readSync3, readdirSync as readdirSync2 } from "node:fs";

// src/checked-reader.ts
import { closeSync, constants, fstatSync, lstatSync, openSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
function plainDirectory(path) {
  try {
    return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
  } catch {
    return false;
  }
}
function plainFile(home2, path) {
  const suffix = relative(home2, path);
  if (!suffix || isAbsolute(suffix)) return;
  const parts = suffix.split(sep);
  if (parts[0] === "..") return;
  let dir = home2;
  for (const name of parts.slice(0, -1)) {
    dir = join(dir, name);
    if (!plainDirectory(dir)) return;
  }
  try {
    const st = lstatSync(path, { throwIfNoEntry: false });
    return st?.isFile() ? st : void 0;
  } catch {
    return;
  }
}
function openChecked(home2, path) {
  const before = plainFile(home2, path);
  if (!before) throw new Error("Not a regular local file");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const st = fstatSync(fd);
    const after = plainFile(home2, path);
    if (!st.isFile() || !after || before.dev !== st.dev || before.ino !== st.ino || after.dev !== st.dev || after.ino !== st.ino) throw new Error("File changed while opening");
    return fd;
  } catch (e) {
    closeSync(fd);
    throw e;
  }
}

// src/events.ts
import { homedir as homedir2 } from "node:os";
import { basename as basename2, dirname as dirname2, join as join4, resolve as resolve2 } from "node:path";

// src/command-results.ts
import { createHash } from "node:crypto";
function fingerprint(command) {
  if (typeof command !== "string" || !command.trim()) return void 0;
  return createHash("sha256").update(command.trim()).digest("hex");
}
var CommandResults = class {
  misses = /* @__PURE__ */ new Set();
  lastFailure = -Infinity;
  batch;
  finish(item, result, at, mini, last) {
    const key = result === "failed" || result === "completed" && this.misses.size ? fingerprint(item.command) : void 0;
    let kind;
    if (result === "failed") {
      kind = at - this.lastFailure <= 3e4 || key && this.misses.has(key) ? "shield" : "oops";
      this.lastFailure = at;
      if (key) {
        if (this.misses.size === 16) this.misses.delete(this.misses.values().next().value);
        this.misses.add(key);
      }
    } else if (result === "completed") {
      this.lastFailure = -Infinity;
      if (key && this.misses.delete(key)) kind = "fixed";
    }
    if (!mini) return kind;
    if (result === "failed" || !this.batch) this.batch = kind;
    if (!last) return;
    const batch = this.batch;
    this.resetBatch();
    return batch;
  }
  resetBatch() {
    this.batch = void 0;
  }
};

// src/codex-guest.ts
import { closeSync as closeSync2, fstatSync as fstatSync2, readSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join as join2, resolve } from "node:path";
var TAIL = 512 * 1024;
var FIRST_LINE_MAX = 32 * 1024;
var STALE = 10 * 6e4;
var SCAN_MS = 1e3;
var CODEX_BIN_RE = /^codex(?:\.exe|\.cmd|\.bat|\.ps1)?$/i;
var NON_WORK_SUBCOMMANDS = /* @__PURE__ */ new Set([
  "plugin",
  "login",
  "logout",
  "mcp",
  "mcp-server",
  "features",
  "completion",
  "cloud",
  "debug",
  "app",
  "app-server",
  "sandbox",
  "help",
  "execpolicy",
  "agents",
  "archive",
  "unarchive",
  "delete",
  "doctor",
  "queue",
  "remote-control",
  "update",
  "apply",
  "migrate-rollouts",
  "migrate-nfs-db",
  "exec-server"
]);
var FLAGS_WITH_VALUE = /* @__PURE__ */ new Set([
  "-m",
  "--model",
  "-c",
  "--config",
  "-C",
  "--cd",
  "-p",
  "--profile",
  "-s",
  "--sandbox",
  "-a",
  "--ask-for-approval",
  "-o",
  "--output-last-message",
  "--output-schema",
  "-i",
  "--image",
  "--add-dir",
  "--color",
  "--local-provider",
  "--enable",
  "--disable",
  "--remote",
  "--remote-auth-token-env",
  "--cyber-access-program",
  "--env",
  "--thread-source"
]);
var SWITCHES = /* @__PURE__ */ new Set([
  "--search",
  "--oss",
  "--full-auto",
  "--no-alt-screen",
  "--no-daemon",
  "--worktree",
  "--cloud",
  "--dangerously-bypass-approvals-and-sandbox",
  "--yolo",
  "--strict-config",
  "--dangerously-bypass-hook-trust",
  "--approve-for-me",
  "--not-so-yolo"
]);
var fields = (value) => value && typeof value === "object" ? value : {};
var str = (value) => typeof value === "string" ? value : "";
var parse = (line) => {
  try {
    return fields(JSON.parse(line));
  } catch {
    return {};
  }
};
function commandList(s) {
  s = s.replace(/\r\n?/g, "\n");
  const commands = [];
  let args = [], word, quote = "";
  let ambiguous = false, redirect = false, heredoc = "";
  const stops = [];
  const flush = () => {
    if (word === void 0) return;
    if (heredoc) stops.push({ delimiter: word, stripTabs: heredoc === "<<-" });
    else if (!redirect) args.push(word);
    word = void 0;
    redirect = false;
    heredoc = "";
  };
  const finish = () => {
    flush();
    if (args.length) commands.push(args);
    args = [];
  };
  const redir = /(?:&>>?|>>?|<<-?|<)(?:&(?:\d+|-))?/y;
  for (let i = 0; i < s.length; i++) {
    const c = s[i], n = s[i + 1];
    if (quote && c === quote) {
      if (quote === "'" && n === "'") {
        word += "'";
        i++;
      } else quote = "";
    } else if (quote !== "'" && (c === "`" || c === "\\" && n && (quote ? /["\n]/ : /[\s"'|&;<>#]/).test(n))) {
      if (!n) return;
      if (n !== "\n") word = (word ?? "") + n;
      i++;
    } else if (quote) {
      word += c;
    } else if (c === '"' || c === "'") {
      word ??= "";
      quote = c;
    } else if (word === void 0 && c === "@" && (n === '"' || n === "'") && s[i + 2] === "\n") {
      const end = s.indexOf("\n" + n + "@", i + 2);
      if (end < 0) return;
      word = "\0";
      i = end + 2;
    } else if (word === void 0 && c === "<" && n === "#") {
      const end = s.indexOf("#>", i + 2);
      if (end < 0) return;
      i = end + 1;
    } else if (word === void 0 && c === "#") {
      while (i + 1 < s.length && s[i + 1] !== "\n") i++;
    } else if (c === ">" || c === "<" || c === "&" && n === ">") {
      if (word && /^(\d+|\*)$/.test(word)) word = void 0;
      flush();
      redir.lastIndex = i;
      const op = redir.exec(s)[0];
      i = redir.lastIndex - 1;
      redirect = !/&(\d+|-)$/.test(op);
      heredoc = op.startsWith("<<") ? op : "";
    } else if ("\n;|&".includes(c)) {
      flush();
      if (redirect) return;
      if ((c === "&" || c === "|") && c === n) {
        ambiguous = true;
        i++;
      } else if (c === "&" && args.length) ambiguous = true;
      finish();
      if (c === "\n") {
        for (const stop of stops) {
          do {
            const start = i + 1, end = s.indexOf("\n", start);
            i = end < 0 ? s.length : end;
            const line = s.slice(start, i);
            if ((stop.stripTabs ? line.replace(/^\t+/, "") : line) === stop.delimiter) break;
            if (end < 0) return;
          } while (true);
        }
        stops.length = 0;
      }
    } else if (/\s/.test(c)) flush();
    else word = (word ?? "") + c;
  }
  finish();
  if (!quote && !redirect && !stops.length) return { commands, ambiguous };
}
function workArgv(a) {
  let i = 0;
  const assignments = () => {
    while (/^[A-Za-z_]\w*=/.test(a[i] ?? "")) i++;
  };
  assignments();
  if (a[i]?.toLowerCase() === "call") i++;
  if (a[i] === "env" || a[i] === "/usr/bin/env") {
    i++;
    while (a[i]?.startsWith("-")) {
      const flag = a[i++];
      if (flag === "--") break;
      if (["-u", "--unset", "-C", "--chdir"].includes(flag)) i++;
      else if (!/^(?:-i|--ignore-environment|-|--(?:unset|chdir)=.+|-[uC].+)$/.test(flag)) return false;
    }
    assignments();
  }
  const exe = (a[i++] ?? "").replace(/\\/g, "/");
  if (/^[\w+.-]+:\/\//.test(exe) || exe.endsWith("/") || !CODEX_BIN_RE.test(basename(exe))) return false;
  let action = "", execSubcommand = false;
  for (; i < a.length; i++) {
    const t = a[i];
    if (t === "--") return !!action || !!a[i + 1];
    if (/^-[hV]/.test(t) || t === "--help" || t === "--version") return false;
    if (FLAGS_WITH_VALUE.has(t)) {
      if (++i >= a.length || /^--?[^-]/.test(a[i])) return false;
    } else if (t.includes("=") && FLAGS_WITH_VALUE.has(t.split("=", 1)[0])) {
      continue;
    } else if (t.startsWith("-") && t !== "-") {
      if (!action && !SWITCHES.has(t) && !/^-[mcCpsaoi].+/.test(t)) return false;
    } else if (!action) {
      if (!t || NON_WORK_SUBCOMMANDS.has(t.toLowerCase())) return false;
      action = t;
      execSubcommand = t === "exec" || t === "e";
    } else if (execSubcommand) {
      if (t === "help") return false;
      execSubcommand = false;
    }
  }
  return !!action;
}
function isCodexWorkCommand(commandLine) {
  return commandList(commandLine)?.commands.some(workArgv) ?? false;
}
function codexExitIsDirect(commandLine) {
  const parsed = commandList(commandLine);
  if (!parsed || parsed.ambiguous) return false;
  const a = parsed.commands;
  return !!a.length && workArgv(a[a.length - 1]) && !a.slice(0, -1).some(workArgv);
}
function classifyCodexTool(name, namespace) {
  if (/cua_repl/.test(str(namespace)) || /web[_.]+(search|run|fetch)|browser|image_query|literature_search|cua_repl/.test(name)) return "web";
  if (name === "send_message_to_user_async") return "reply";
  if (/agent|send_message|send_input/.test(name)) return "team";
  if (/apply_patch|edit_file|write_file|create_file|FileChange/.test(name)) return "code";
  if (/read|search|list_|get_|find_|view_|grep|glob|ImageView/.test(name)) return "read";
  return "command";
}
function consumeCodexRecord(t, record, now) {
  if (record.type !== "response_item" && record.type !== "event_msg" && record.type !== "compacted") return;
  const p = fields(record.payload);
  const kind = str(p.type);
  if (record.type !== "compacted" && !kind) return;
  const time = Date.parse(str(record.timestamp));
  if (!Number.isFinite(time) || time < t.createdAt || now - time > STALE) return;
  if (time > now) return time;
  t.latest = Math.max(t.latest, time);
  const show = (act, duration = 0) => {
    t.act = act;
    t.until = duration ? time + duration : 0;
    t.active = !["idle", "pause", "done", "lost", "spent"].includes(act);
    if (t.active) delete t.spent;
  };
  const work = (act, finished = false) => {
    if (act !== "team") t.task = act;
    show(act, finished ? 1800 : 0);
  };
  if (record.type === "compacted" || kind === "compaction" || kind === "context_compacted") {
    show("compact", 3e3);
    return;
  }
  if (record.type === "response_item") {
    switch (kind) {
      case "message":
        if (p.role === "assistant") work("reply");
        else if (p.role === "user" && !t.active) show("ponder");
        break;
      case "reasoning":
        if (!(t.until > time && (t.act === "compact" || t.act === t.task))) show(t.task ? "think" : "ponder");
        break;
      case "web_search_call":
        work("web", true);
        break;
      case "function_call":
      case "custom_tool_call": {
        const name = str(p.name);
        const nested = name === "exec" ? /\btools\.([\w]+)/.exec(str(p.input))?.[1] : void 0;
        work(classifyCodexTool(nested ?? name, p.namespace));
        break;
      }
      case "function_call_output":
      case "custom_tool_call_output":
        if (t.active && t.act !== "compact") t.until = time + 1800;
        break;
    }
    return;
  }
  if (record.type !== "event_msg") return;
  switch (kind) {
    case "task_started":
    case "turn_started":
      t.task = null;
      t.computer = (t.computer + 1) % 5;
      show("ponder");
      break;
    case "user_message":
      show("ponder");
      break;
    case "agent_message":
      work("reply");
      break;
    case "agent_reasoning":
      if (!(t.until > time && (t.act === "compact" || t.act === t.task))) show(t.task ? "think" : "ponder");
      break;
    case "task_complete":
    case "turn_complete":
      if (!t.spent) show("done", 4400);
      break;
    case "turn_aborted":
      show("pause", 15e3);
      break;
    case "stream_error":
      show("stuck", 15e3);
      break;
    case "error": {
      const err = p.codex_error_info;
      if (/usage_limit|rate_limit|usageLimit|rateLimit/.test(str(err) || Object.keys(fields(err))[0] || "")) {
        t.spent = { how: "slump", from: time, isAtDesk: !!t.task };
        show("spent", STALE);
      } else {
        show("lost", 15e3);
      }
      break;
    }
    case "exec_command_begin":
      work("command");
      break;
    case "exec_command_end":
      work("command", true);
      break;
    case "patch_apply_begin":
      work("code");
      break;
    case "patch_apply_end":
      work("code", true);
      break;
    case "web_search_begin":
      work("web");
      break;
    case "web_search_end":
      work("web", true);
      break;
    case "mcp_tool_call_begin":
    case "mcp_tool_call_end": {
      const inv = fields(p.invocation);
      work(classifyCodexTool(str(inv.tool ?? p.tool), inv.server ?? p.server), kind === "mcp_tool_call_end");
      break;
    }
    case "collab_waiting_begin":
      work("team");
      break;
    case "item_started":
    case "item_completed": {
      const item = fields(p.item);
      const done = kind === "item_completed";
      switch (item.type) {
        case "UserMessage":
          show("ponder");
          break;
        case "Reasoning":
          if (t.active && !(t.until > time && (t.act === "compact" || t.act === t.task))) show(t.task ? "think" : "ponder");
          break;
        case "CommandExecution": {
          const parts = Array.isArray(item.parsed_cmd) ? item.parsed_cmd : [];
          const isRead = parts.length > 0 && parts.every((c) => ["read", "search", "list_files"].includes(str(fields(c).type)));
          work(isRead ? "read" : "command", done);
          break;
        }
        case "FileChange":
          work("code", done);
          break;
        case "WebSearch":
          work("web", done);
          break;
        case "CollabAgentToolCall":
          if (t.active) work("team", done);
          break;
      }
      break;
    }
  }
}
function dateFolders(home2, now) {
  const dirs = [];
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  for (const d of [today, yesterday]) {
    let path = home2;
    if (!plainDirectory(path)) continue;
    const parts = [
      "sessions",
      String(d.getFullYear()),
      String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0")
    ];
    if (parts.every((name) => plainDirectory(path = join2(path, name)))) dirs.push(path);
  }
  return dirs;
}
function bytes(fd, start, count) {
  const buf = Buffer.allocUnsafe(count);
  for (let n = 0; n < count; ) {
    const read = readSync(fd, buf, n, count - n, start + n);
    if (!read) throw new Error("File changed during read");
    n += read;
  }
  return buf;
}
function version(s) {
  return [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join("/");
}
function session(home2, path, now, consume2) {
  let fd;
  try {
    if (!plainDirectory(home2)) return;
    fd = openChecked(home2, path);
    if (!plainDirectory(home2)) return;
    const stat = fstatSync2(fd);
    let first = bytes(fd, 0, Math.min(stat.size, FIRST_LINE_MAX));
    if (!first.includes(10) && first.length < stat.size) first = bytes(fd, 0, Math.min(stat.size, TAIL));
    const end = first.indexOf(10);
    if (end < 0) return;
    const r = parse(first.toString("utf8", 0, end));
    const p = fields(r.payload);
    if (r.type !== "session_meta" || p.source !== "cli" && p.source !== "exec") return;
    if (p.originator !== void 0 && p.originator !== "codex_exec" && p.originator !== "codex_cli_rs") return;
    const createdAt = Date.parse(str(p.timestamp) || str(r.timestamp));
    if (!Number.isFinite(createdAt) || createdAt > now) return;
    const out = consume2({ path, createdAt, id: str(p.id) }, fd, stat);
    if (plainDirectory(home2) && version(fstatSync2(fd)) === version(stat)) return out;
  } catch {
  } finally {
    if (fd !== void 0) try {
      closeSync2(fd);
    } catch {
    }
  }
}
function observe(home2, b, now) {
  return session(home2, b.meta.path, now, (m, fd, s) => {
    if (m.createdAt !== b.meta.createdAt || m.id !== b.meta.id) return;
    if (b.snapshot?.version === version(s) && b.snapshot.track.latest <= now && now < b.snapshot.nextAt) return b.snapshot;
    const t = {
      path: m.path,
      offset: 0,
      size: s.size,
      inode: s.ino,
      mtime: s.mtimeMs,
      createdAt: m.createdAt,
      latest: m.createdAt,
      act: "ponder",
      task: null,
      computer: 0,
      until: 0,
      active: true
    };
    const start = Math.max(0, s.size - TAIL);
    const from = start ? start - 1 : 0;
    const buf = bytes(fd, from, s.size - from);
    let pos = start ? buf.indexOf(10) + 1 : 0;
    let nextAt = Infinity;
    if (!start || pos) {
      for (let end; (end = buf.indexOf(10, pos)) !== -1; pos = end + 1) {
        const deferred = consumeCodexRecord(t, parse(buf.toString("utf8", pos, end)), now);
        if (deferred !== void 0) nextAt = Math.min(nextAt, deferred);
      }
    }
    return { version: version(s), track: t, nextAt };
  });
}
function createCodexGuestWatcher(codexHome) {
  const home2 = resolve(codexHome || process.env.CODEX_HOME || join2(homedir(), ".codex"));
  const bindings = /* @__PURE__ */ new Map();
  const retired = /* @__PURE__ */ new Map();
  let unresolved = /* @__PURE__ */ new Map();
  let uncertain = [];
  let lastScan = -Infinity;
  return {
    poll(requests, now, ended = []) {
      const results = /* @__PURE__ */ new Map();
      const active = new Map(requests.map((r) => [r.key, r.startedAt]));
      const closed = new Map(ended.map((item) => [item.key, item]));
      for (const [k, b] of bindings) {
        if (active.get(k) === b.startedAt) continue;
        retired.set(b.meta.path, b.meta.createdAt);
        bindings.delete(k);
        closed.delete(k);
      }
      const earliest = requests.reduce((v, r) => Math.min(v, r.startedAt), Infinity);
      for (const [key, startedAt] of unresolved) {
        if (active.get(key) !== startedAt && !closed.has(key)) closed.set(key, { key, startedAt, endedAt: now });
      }
      for (const { startedAt, endedAt } of closed.values()) {
        if (endedAt >= earliest) uncertain.push({ start: startedAt, end: endedAt });
      }
      const merged = [];
      for (const span of uncertain.sort((a, b) => a.start - b.start)) {
        if (span.end < earliest) continue;
        const prev = merged.at(-1);
        if (prev && span.start <= prev.end) prev.end = Math.max(prev.end, span.end);
        else merged.push(span);
      }
      uncertain = merged;
      for (const [path, time] of retired) {
        if (time < earliest) retired.delete(path);
      }
      const pending2 = requests.filter((r) => !bindings.has(r.key)).sort((a, b) => a.startedAt - b.startedAt);
      if (!pending2.length) lastScan = -Infinity;
      if (pending2.length && now - lastScan >= SCAN_MS) {
        lastScan = now;
        const used = new Set([...bindings.values()].map((b) => b.meta.path));
        const found = [];
        try {
          scan: for (const dir of dateFolders(home2, now)) {
            for (const ent of readdirSync(dir, { withFileTypes: true })) {
              if (!ent.isFile() || !ent.name.endsWith(".jsonl")) continue;
              const path = join2(dir, ent.name);
              if (used.has(path)) continue;
              const st = plainFile(home2, path);
              if (!st || st.mtimeMs < pending2[0].startedAt) continue;
              const meta = session(home2, path, now, (m) => m);
              if (meta && meta.createdAt >= pending2[0].startedAt && retired.get(path) !== meta.createdAt && !uncertain.some((span) => span.start <= meta.createdAt && meta.createdAt <= span.end)) found.push(meta);
              if (found.length > pending2.length) break scan;
            }
          }
          found.sort((a, b) => a.createdAt - b.createdAt);
          if (found.length === pending2.length && found.every((m, i) => pending2[i].startedAt <= m.createdAt && (!pending2[i + 1] || m.createdAt < pending2[i + 1].startedAt))) {
            pending2.forEach((r, i) => bindings.set(r.key, { startedAt: r.startedAt, meta: found[i] }));
          }
        } catch {
        }
      }
      unresolved = new Map([...active].filter(([key]) => !bindings.has(key)));
      for (const r of requests) {
        const b = bindings.get(r.key);
        const snap = b && observe(home2, b, now);
        if (b && snap) b.snapshot = snap;
        const t = snap?.track;
        if (!t || now - t.latest > STALE) {
          results.set(r.key, {
            latest: r.startedAt,
            activity: { act: "ponder", task: null, computer: 0, helpers: [], born: 0 }
          });
          continue;
        }
        const act = t.until && now >= t.until ? t.active ? "think" : "idle" : t.act;
        results.set(r.key, { latest: t.latest, activity: {
          act,
          task: act === "idle" || act === "sleep" ? null : t.task,
          computer: t.computer,
          helpers: [],
          born: 0,
          spent: act === "spent" ? t.spent : void 0
        } });
      }
      return results;
    }
  };
}

// src/receipts.ts
import { closeSync as closeSync3, fstatSync as fstatSync3, lstatSync as lstatSync2, mkdirSync, readSync as readSync2, writeFileSync } from "node:fs";
import { dirname, join as join3 } from "node:path";
var MAX_BYTES = 64 * 1024;
var CACHE_TTL = 700;
var MAX_CACHE = 256;
var VIEW_TIME_RE = /last_user_view_time:\s*\{\s*seconds:\s*(\d+)(?:\s+nanos:\s*(\d+))?\s*\}/;
var MARKED_UNREAD_RE = /marked_as_unread:\s*(true|false)/;
var ARCHIVED_RE = /\barchived:\s*(true|false)\b/;
function receiptReader() {
  const cache = /* @__PURE__ */ new Map();
  return (brainRoot, id, now) => {
    const path = join3(dirname(brainRoot), "annotations", id + ".pbtxt");
    const cached = cache.get(path);
    if (cached && now < cached.next) return cached.receipt;
    const info = plainFile(dirname(brainRoot), path);
    if (!info?.isFile() || info.size > MAX_BYTES) {
      if (cache.size >= MAX_CACHE && !cached) cache.delete(cache.keys().next().value);
      cache.set(path, { next: now + CACHE_TTL, mtimeMs: 0, size: -1, receipt: void 0 });
      return void 0;
    }
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      cached.next = now + CACHE_TTL;
      return cached.receipt;
    }
    let receipt;
    let fd;
    try {
      fd = openChecked(dirname(brainRoot), path);
      const stat = fstatSync3(fd);
      if (stat.isFile() && stat.size <= MAX_BYTES) {
        const buf = Buffer.allocUnsafe(stat.size);
        const n = readSync2(fd, buf, 0, stat.size, 0);
        const text = buf.toString("utf8", 0, n);
        const archivedMatch = ARCHIVED_RE.exec(text);
        if (archivedMatch?.[1] === "true") {
          receipt = { viewMs: Infinity, markedUnread: false };
        } else {
          const viewMatch = VIEW_TIME_RE.exec(text);
          const unreadMatch = MARKED_UNREAD_RE.exec(text);
          if (viewMatch || unreadMatch) {
            const seconds = viewMatch ? Number(viewMatch[1]) : 0;
            const nanos = viewMatch?.[2] ? Number(viewMatch[2]) : 0;
            const viewMs = Number.isFinite(seconds) && Number.isFinite(nanos) ? seconds * 1e3 + Math.floor(nanos / 1e6) : 0;
            receipt = {
              viewMs,
              markedUnread: unreadMatch?.[1] === "true"
            };
          }
        }
      }
    } catch {
      if (cached) cached.next = now + CACHE_TTL;
      return cached?.receipt;
    } finally {
      if (fd !== void 0) {
        try {
          closeSync3(fd);
        } catch {
        }
      }
    }
    if (cache.size >= MAX_CACHE && !cached) cache.delete(cache.keys().next().value);
    cache.set(path, { next: now + CACHE_TTL, mtimeMs: info.mtimeMs, size: info.size, receipt });
    return receipt;
  };
}
function sinceMarker(dataDir) {
  if (!dataDir) return Date.now();
  try {
    mkdirSync(dataDir, { recursive: true, mode: 448 });
    const marker = join3(dataDir, "parallel-since");
    if (!lstatSync2(marker, { throwIfNoEntry: false })) {
      try {
        writeFileSync(marker, "", { flag: "wx", mode: 384 });
      } catch {
      }
    }
    const stat = lstatSync2(marker, { throwIfNoEntry: false });
    return stat ? Math.floor(stat.mtimeMs) : Date.now();
  } catch {
    return Date.now();
  }
}

// src/events.ts
var POLL = 350;
var STALE2 = 10 * 6e4;
var MAX_SLEEP = 12 * 60 * 6e4;
var FINISH_SCAN_MS = 1e4;
var MAX_UNREAD = 6;
var SLEEP_TAIL = 64 * 1024;
var TAIL2 = 512 * 1024;
var MAX_ACTIVE = 48;
var SPAWN_GRACE = 3e4;
var HELPER_FRESH = 12e4;
var FINISH_MS = 4400;
var SHELL_RESULT_MS = 5500;
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var MESSAGE_PREAMBLE_RE = /^The following is a <SYSTEM_MESSAGE> not actually sent by the user\. It is provided by the system as important information to pay attention to\.[ \t]*\r?\n\s*(?=<SYSTEM_MESSAGE>)/i;
var MESSAGE_RE = /^(?:<SYSTEM_MESSAGE>\s*)?(?:\[Message\][ \t]+)?(?:timestamp=\S+[ \t]+)?sender=(\S+)[ \t]+(?:priority=\S+[ \t]+)?content=/i;
function messageEnvelope(content) {
  const text = content.trimStart().replace(MESSAGE_PREAMBLE_RE, "");
  const envelope = MESSAGE_RE.exec(text);
  return { sender: envelope?.[1], body: text.slice(envelope?.[0].length ?? 0) };
}
function agentSender(content) {
  const id = messageEnvelope(content).sender;
  return id && UUID_RE.test(id) ? id : void 0;
}
var SUBAGENT_ID_RE = /"conversationId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i;
var BG_TASK_ID_RE = /^(?:Created At:[ \t]*([^\r\n]+)\r?\n)?Tool is running as a background task with task id:[ \t]*([0-9a-f-]+\/task-\d+)[ \t]*(?=\r?\n|$)/i;
var TIMER_TASK_DESC_RE = /^\r?\nTask Description:[ \t]*(?:Timer|Cron):/i;
var BG_TASK_DONE_RE = /^Task id "([0-9a-f-]+\/task-\d+)" (finished|was cancel(?:ed|led)) with result:/i;
var BG_TASK_SENDER_RE = /^[0-9a-f-]+\/task-\d+$/i;
var HEARTBEAT_RE = /^(?:Background command is )?still running\b/i;
var EXIT_CODE_RE = /^Command exited with code (-?\d+)\.?$/i;
var TRUNCATED_HEADER_RE = /^The tool's output was truncated due to being too long\./;
var PREVIEW_HEADER_RE = /^Here is a preview\b.*:$/;
var DURATION_HEADER_RE = /^Duration:\s*\S+/;
var OUTPUT_SECTION_RE = /^Command output:$/i;
var CLIP_MS = 4 * 1e3;
var invocation = 0;
function taskStart(row, owner2) {
  const status2 = str2(row.status);
  if (status2 !== "RUNNING" && status2 !== "DONE" && status2 !== "") return;
  if (row.exit_code != null) return;
  const text = str2(row.content).trimStart();
  const m = BG_TASK_ID_RE.exec(text);
  if (!m || !m[2].startsWith(owner2 + "/task-")) return;
  if (m[1] && !Number.isFinite(Date.parse(m[1]))) return;
  if (TIMER_TASK_DESC_RE.test(text.slice(m[0].length))) return;
  return m[2];
}
function taskNotice(row) {
  const { sender, body } = messageEnvelope(str2(row.content));
  if (sender && !BG_TASK_SENDER_RE.test(sender)) return;
  const match = BG_TASK_DONE_RE.exec(body);
  if (!match || sender && sender !== match[1]) {
    if (sender) return { id: sender, kind: "progress", heartbeat: HEARTBEAT_RE.test(body) };
    return;
  }
  if (row.status === "RUNNING") return { id: match[1], kind: "progress", heartbeat: false };
  const rawLines = body.slice(match[0].length).split(/\r?\n/).map((s) => s.trim());
  const header = [];
  for (const line of rawLines) {
    if (OUTPUT_SECTION_RE.test(line)) break;
    if (line) header.push(line);
  }
  let idx = 0;
  if (idx < header.length && TRUNCATED_HEADER_RE.test(header[idx])) {
    idx++;
    if (idx < header.length && PREVIEW_HEADER_RE.test(header[idx])) idx++;
  }
  if (idx < header.length && DURATION_HEADER_RE.test(header[idx])) idx++;
  const rest = header.slice(idx);
  const codes = rest.map((s) => EXIT_CODE_RE.exec(s)).filter((m) => !!m);
  const canceled = match[2].toLowerCase() !== "finished";
  const code = !canceled && codes.length === 1 && EXIT_CODE_RE.test(rest[0] ?? "") ? Number(codes[0][1]) : void 0;
  const nonzero = codes.some((m) => Number(m[1]) !== 0);
  return { kind: "finished", id: match[1], code, nonzero, canceled, summary: rest[0] ?? "" };
}
function outcome(status2, exit, guest, summary = "") {
  if (status2 === "CANCELED" || status2 === "RUNNING") return "stopped";
  if (status2 === "ERROR" || exit !== void 0 && exit !== 0) return "failed";
  if (exit === 0) return "completed";
  if (/timed out|killed|canceled|cancelled|abort/i.test(summary)) return "stopped";
  if (/failed|error/i.test(summary)) return "failed";
  return guest ? "stopped" : "completed";
}
function brainRoots(home2) {
  const custom = home2 || process.env.ANTIGRAVITY_HOME;
  if (custom) return [join4(resolve2(custom), "brain")];
  const base = join4(homedir2(), ".gemini");
  return [
    join4(base, "antigravity", "brain"),
    join4(base, "antigravity-ide", "brain"),
    join4(base, "antigravity-cli", "brain")
  ];
}
var fields2 = (value) => value && typeof value === "object" ? value : {};
var str2 = (value) => typeof value === "string" ? value : "";
var parse2 = (line) => {
  try {
    return fields2(JSON.parse(line));
  } catch {
    return {};
  }
};
function unquote(value) {
  const s = str2(value).trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      const decoded = JSON.parse(s);
      if (typeof decoded === "string") return decoded;
    } catch {
    }
  }
  return s;
}
function parseNum(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const s = unquote(value);
  if (s && /^-?\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return void 0;
}
function parseSteps(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
      if (typeof parsed === "string") {
        const inner = JSON.parse(parsed);
        if (Array.isArray(inner)) return inner;
      }
    } catch {
    }
  }
  return void 0;
}
var READ_TOOLS = /* @__PURE__ */ new Set([
  "read_file",
  "view_file",
  "list_dir",
  "grep_search",
  "find_by_name",
  "read_resource",
  "list_resources",
  "read_url_content"
]);
var CODE_TOOLS = /* @__PURE__ */ new Set([
  "edit_file",
  "write_file",
  "replace_file_content",
  "multi_replace_file_content",
  "write_to_file"
]);
var TEAM_TOOLS = /* @__PURE__ */ new Set([
  "invoke_subagent",
  "send_message",
  "manage_subagents",
  "define_subagent",
  "run_workflow",
  "swarm"
]);
var IGNORE_TOOLS = /* @__PURE__ */ new Set(["update_focus", "update_steps", "exit_plan_mode", "enter_plan_mode"]);
function classifyTool(name) {
  if (IGNORE_TOOLS.has(name)) return "ignore";
  if (name === "ask_question") return "question";
  if (name === "schedule") return "sleep";
  if (name === "search_web" || /browser/i.test(name)) return "web";
  if (CODE_TOOLS.has(name)) return "code";
  if (TEAM_TOOLS.has(name)) return "team";
  if (READ_TOOLS.has(name) || /^(read|view|list|get|find|grep|search)_/.test(name)) return "read";
  return "command";
}
var WORK_RANK = {
  team: 1,
  reply: 1,
  read: 2,
  web: 3,
  command: 4,
  code: 5
};
function scheduleSleep(calls, stepId, at, now) {
  for (const raw of calls) {
    const call = fields2(raw);
    if (str2(call.name) !== "schedule") continue;
    const args = fields2(call.args);
    const dur = parseNum(args.DurationSeconds);
    if (dur !== void 0 && dur >= 5 && dur * 1e3 <= MAX_SLEEP && at + dur * 1e3 > now) {
      return { id: stepId, until: at + Math.round(dur * 1e3) };
    }
  }
  return void 0;
}
function errorAct(row) {
  const errText = str2(row.error) || str2(row.content);
  if (/RESOURCE_EXHAUSTED|quota|rate.?limit|usage limit|\b429\b/i.test(errText)) return "spent";
  if (/attempt \d|No capacity|\b503\b|Unavailable|tls|timeout/i.test(errText)) return "stuck";
  return "lost";
}
function consume(t, record, now, nextMail, nextReaction, limit, replayJob = false) {
  const type = str2(record.type);
  if (!type) return;
  const status2 = str2(record.status);
  const stamp = Date.parse(str2(record.created_at));
  const time = Number.isFinite(stamp) ? Math.min(stamp, now) : t.mtime;
  const calls = Array.isArray(record.tool_calls) ? record.tool_calls : [];
  const sleep = type === "PLANNER_RESPONSE" && status2 === "DONE" && calls.length > 0 && Number.isFinite(stamp) && stamp <= now ? scheduleSleep(calls, String(record.step_index ?? time), time, now) : void 0;
  if (t.sleep && !sleep) {
    const wakes = type === "USER_INPUT" || type === "SYSTEM_MESSAGE" || type === "ERROR_MESSAGE" || type === "PLANNER_RESPONSE" && (status2 === "CANCELED" || calls.some((raw) => {
      const kind = classifyTool(str2(fields2(raw).name));
      return kind !== "ignore" && kind !== "sleep";
    }));
    if (wakes) delete t.sleep;
  }
  if (now - time > Math.max(STALE2, limit) && !sleep && !replayJob) return;
  t.latest = Math.max(t.latest, time);
  const retire = (item) => {
    if (item?.guest) (t.guestEnds ??= []).push({ ...item.guest, endedAt: time });
  };
  const clearForeground = () => {
    t.openCalls.forEach(retire);
    t.openCalls = [];
    delete t.question;
    delete t.foreground;
  };
  const clearCalls = (keepJobs = false) => {
    clearForeground();
    delete t.handoffUntil;
    delete t.peekUntil;
    delete t.waitingOnJobs;
    if (keepJobs && t.jobs?.size) return;
    t.jobs?.forEach(retire);
    delete t.jobs;
    delete t.shell;
    delete t.shellUntil;
  };
  const show = (act, duration = 0, keepSleep = false) => {
    if (!keepSleep) delete t.sleep;
    t.activity = time;
    t.act = act;
    t.until = duration ? time + duration : 0;
    t.active = !["idle", "pause", "done", "lost", "spent"].includes(act);
    if (!t.active) clearCalls();
    if (t.active) {
      delete t.doneAt;
      delete t.cut;
      delete t.spent;
    }
  };
  const work = (act, finished = false, keepSleep = false) => {
    if (act !== "team") t.task = act;
    show(act, finished ? 1800 : 0, keepSleep);
  };
  const agent = (id, state) => {
    state = state.toLowerCase();
    if (!id) return;
    const cut = /fail|errored/.test(state) ? "failed" : /shutdown|abort|closed|stopped/.test(state) ? "stopped" : void 0;
    if (t.agents.size >= 64) t.agents.delete(t.agents.keys().next().value ?? "");
    t.agents.set(id, {
      active: /^(started|running|pending_init|pendinginit|resumed|in_progress)$/.test(state),
      at: time,
      ...cut && { cut }
    });
  };
  const send = (way, target) => {
    if (now - time < 2500) t.mail = [...t.mail.slice(-3), { id: nextMail(), way, ...target && { target } }];
  };
  const react = (kind, mini = false, handoff = false) => {
    if (now - time >= 2500) return;
    const id = nextReaction();
    t.reactions.push({ id, kind, mini, ...handoff && { handoff: true } });
    if (handoff) t.handoffUntil = Math.max(t.handoffUntil ?? now, now) + CLIP_MS;
    return id;
  };
  switch (type) {
    case "USER_INPUT": {
      t.turn = time;
      t.prompted = time;
      delete t.doneAt;
      t.task = null;
      t.computer = (t.computer + 1) % 5;
      t.mail = [];
      t.reactions = [];
      t.commandResults = new CommandResults();
      t.doneSteps = 0;
      t.lastChecklistAt = 0;
      clearCalls(true);
      for (const [id, info] of t.agents) {
        if (info.active) t.agents.delete(id);
        else delete info.cut;
      }
      delete t.compacted;
      delete t.sleep;
      delete t.question;
      show("ponder");
      break;
    }
    case "PLANNER_RESPONSE": {
      if (status2 === "CANCELED") {
        t.cut = "stopped";
        show("pause", 15e3);
        break;
      }
      if (status2 !== "DONE" && status2 !== "") break;
      if (calls.length > 0) {
        delete t.waitingOnJobs;
        let strongest;
        let hasNonSleepWork = false;
        for (const raw of calls) {
          const call = fields2(raw);
          const name = str2(call.name);
          if (!name) continue;
          const args = fields2(call.args);
          let kind = classifyTool(name);
          if (kind === "sleep") {
            const dur = parseNum(args.DurationSeconds);
            if (dur === void 0 || dur < 5 || dur * 1e3 > MAX_SLEEP) {
              kind = "command";
            }
          }
          const runCommand = name === "run_command";
          const isCommand = runCommand || kind === "command";
          const command = runCommand ? unquote(args.CommandLine).trim() || void 0 : void 0;
          const guest = command && isCodexWorkCommand(command) ? { key: String(++invocation), startedAt: time } : void 0;
          if (t.openCalls.length < 128) t.openCalls.push({ isSchedule: name === "schedule", isCommand, runCommand, command, guest, since: time });
          if (runCommand) t.foreground = true;
          if (kind === "question") t.question = "ask";
          if (name === "send_message") {
            const recipient = unquote(args.Recipient);
            if (UUID_RE.test(recipient)) send("out", recipient);
          } else if (name === "manage_task") {
            const action = unquote(args.Action).toLowerCase();
            const tid = unquote(args.TaskId);
            if (action === "kill") {
              retire(t.jobs?.get(tid));
              if (tid && t.jobs?.delete(tid)) {
                if (t.shell !== "failed") t.shell = "stopped";
                if (!t.jobs.size) {
                  const batch = t.commandResults.finish({}, "stopped", time, true, true);
                  if (batch === "oops" || batch === "shield") react(batch, true, true);
                  delete t.jobs;
                  delete t.waitingOnJobs;
                  delete t.peekUntil;
                  t.shellUntil = time + SHELL_RESULT_MS;
                }
              }
            } else if (t.jobs?.size && (action === "list" || action === "status" && tid && t.jobs.has(tid))) {
              const id = react("peek");
              if (id !== void 0) {
                const targets = action === "list" ? [...t.jobs.values()] : [t.jobs.get(tid)];
                const checks = t.peekChecks ??= /* @__PURE__ */ new Map();
                checks.set(id, { at: time, targets });
              }
            }
          }
          if (name === "exit_plan_mode") {
            react("blueprint");
          } else if (name === "enter_plan_mode") {
            react("review");
          } else if (name === "update_steps") {
            const steps = parseSteps(args.steps);
            if (steps && steps.length >= 2) {
              const doneCount = steps.filter((s) => str2(fields2(s).status) === "done").length;
              if (doneCount > t.doneSteps) {
                t.doneSteps = doneCount;
                if (time - t.lastChecklistAt >= 4e3 || doneCount === steps.length) {
                  t.lastChecklistAt = time;
                  react("checklist");
                }
              }
            }
          } else if ((name === "write_file" || name === "edit_file" || name === "write_to_file") && args.ArtifactMetadata !== void 0) {
            react("artifact");
          } else if (name === "invoke_subagent") {
            const subType = unquote(args.TypeName).toLowerCase();
            if (subType === "image-generator") react("easel");
            else if (subType === "browser") react("shutter");
          }
          if (kind !== "ignore" && kind !== "question" && kind !== "sleep") {
            hasNonSleepWork = true;
            if (!strongest || WORK_RANK[kind] > WORK_RANK[strongest]) strongest = kind;
          }
        }
        if (sleep) {
          if (strongest) work(strongest, false, true);
          else show("think", 0, true);
          t.sleep = sleep;
        } else if (strongest) {
          work(strongest, false, !hasNonSleepWork);
        } else {
          if (!(t.until > time && (t.act === "compact" || t.act === t.task))) {
            show(t.task ? "think" : "ponder", 0, !!t.sleep);
          }
        }
      } else {
        if (!t.spent && !t.cut) {
          const activeSleep = t.sleep && now < t.sleep.until ? t.sleep : void 0;
          if (t.jobs?.size) {
            clearForeground();
            show("think", 0, !!activeSleep);
            t.waitingOnJobs = true;
          } else {
            show("done", Math.max(FINISH_MS, (t.handoffUntil ?? 0) - time), !!activeSleep);
            if (activeSleep) t.sleep = activeSleep;
            else t.doneAt = time;
          }
        }
      }
      break;
    }
    case "GENERIC": {
      const popped = t.openCalls.shift();
      delete t.question;
      if (!t.openCalls.some((c) => c.isCommand)) delete t.foreground;
      const content = str2(record.content);
      if (content.includes("Created the following subagent")) {
        const match = SUBAGENT_ID_RE.exec(content);
        if (match) agent(match[1], "started");
      }
      const jobId = popped?.isSchedule ? void 0 : taskStart(record, t.id);
      if (jobId) {
        if (!t.jobs) {
          t.jobs = /* @__PURE__ */ new Map();
          delete t.shell;
          delete t.shellUntil;
          t.commandResults.resetBatch();
        }
        if (t.jobs.size < 64 || t.jobs.has(jobId)) {
          t.jobs.set(jobId, { since: time, command: popped?.command, guest: popped?.guest });
        }
      } else if (popped?.runCommand) {
        retire(popped);
        const exitCode = parseNum(record.exit_code);
        const result = outcome(status2, exitCode, !!popped.guest);
        if (result === "failed" && !t.jobs) {
          t.shell = "failed";
          t.shellUntil = time + SHELL_RESULT_MS;
        }
        const kind = t.commandResults.finish({ command: popped.command }, result, time, false, true);
        if (popped.guest && result === "completed") {
          if (codexExitIsDirect(popped.command)) react("nuzzle", false, true);
        } else if (kind) react(kind, false, !!popped.guest);
      } else {
        const exitCode = parseNum(record.exit_code);
        const failed = status2 === "ERROR" || exitCode !== void 0 && exitCode !== 0;
        if (failed && (popped?.isCommand || exitCode !== void 0)) {
          t.shell = "failed";
          t.shellUntil = time + SHELL_RESULT_MS;
        }
      }
      if (t.active) {
        t.activity = time;
        if (t.act !== "compact") t.until = time + 1800;
      }
      break;
    }
    case "SYSTEM_MESSAGE": {
      delete t.sleep;
      const content = str2(record.content);
      const notice = taskNotice(record);
      if (notice?.kind === "progress") {
        const job = t.jobs?.get(notice.id);
        if (job && notice.heartbeat && Number.isFinite(stamp) && stamp <= now) {
          job.activeAt = Math.max(job.activeAt ?? job.since, time);
          t.activity = Math.max(t.activity, time);
        }
        break;
      }
      if (notice) {
        const taskId = notice.id;
        const job = t.jobs?.get(taskId);
        if (job && t.jobs) {
          retire(job);
          t.jobs.delete(taskId);
          t.activity = time;
          const explicit = parseNum(record.exit_code);
          const conflict = explicit === 0 && notice.nonzero || explicit !== void 0 && notice.code !== void 0 && explicit !== notice.code;
          const code = "exit_code" in record ? explicit : notice.code;
          const result = outcome(notice.canceled ? "CANCELED" : conflict ? "ERROR" : status2, code, !!job.guest, notice.summary);
          if (result === "failed" || !t.shell || t.shell === "completed") t.shell = result;
          const last = t.jobs.size === 0;
          if (job.guest) {
            const kind = t.commandResults.finish({ command: job.command }, result, time, false, true);
            if (last) {
              const batch = t.commandResults.finish({}, "stopped", time, true, true);
              if (batch && (batch !== "fixed" || t.shell === "completed")) react(batch, true, true);
            }
            if (result === "completed" && codexExitIsDirect(job.command)) react("nuzzle", false, true);
            else if (result === "failed" && kind) react(kind, true, true);
          } else {
            const kind = t.commandResults.finish({ command: job.command }, result, time, true, last);
            if (kind && (kind !== "fixed" || t.shell === "completed")) react(kind, true);
          }
          if (last) {
            delete t.jobs;
            delete t.waitingOnJobs;
            delete t.peekUntil;
            t.shellUntil = time + SHELL_RESULT_MS;
          }
        }
        break;
      }
      if (content.includes("[plan review]") || content.includes("[plan review due]")) {
        react("review");
        if (!t.active) show("ponder");
      }
      if (content.includes("BROWSER_HOST_FACTS")) react("shutter");
      if (agentSender(content)) {
        if (t.active) {
          send("in");
          if (t.act === "ponder") show("think");
        } else {
          show("ponder");
        }
      } else if (!t.active && t.turn > 0) {
        t.activity = time;
      }
      break;
    }
    case "ERROR_MESSAGE": {
      const act = errorAct(record);
      if (act === "spent") {
        t.spent = { how: "slump", from: time, isAtDesk: !!t.task };
        show("spent", STALE2);
      } else if (act === "stuck") {
        show("stuck", 15e3);
      } else {
        t.cut = "failed";
        show("lost", 15e3);
      }
      break;
    }
    case "CHECKPOINT": {
      t.compacted = true;
      show("compact", 4e3);
      react("summary");
      break;
    }
  }
}
function discover(roots, since) {
  const out = [];
  for (const root of roots) {
    try {
      if (!plainDirectory(root)) continue;
      for (const entry of readdirSync2(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || !UUID_RE.test(entry.name)) continue;
        const path = join4(root, entry.name, ".system_generated", "logs", "transcript.jsonl");
        const stat = plainFile(dirname2(root), path);
        if (stat?.isFile() && stat.mtimeMs >= since) {
          out.push({ path, id: entry.name, root, mtime: stat.mtimeMs, size: stat.size });
        }
      }
    } catch {
    }
  }
  return out;
}
function transcriptRows(buf, pos = 0, lastStep = -1) {
  const rows = [];
  for (let end; (end = buf.indexOf(10, pos)) !== -1; pos = end + 1) {
    const line = buf.toString("utf8", pos, end).trim();
    if (!line) continue;
    const row = parse2(line);
    const step = parseNum(row.step_index);
    if (step !== void 0) {
      if (step <= lastStep) continue;
      lastStep = step;
    }
    rows.push(row);
  }
  return { rows, pos, lastStep };
}
function pendingTasks(rows, owner2) {
  const jobs = /* @__PURE__ */ new Map();
  const openSchedule = [];
  for (const row of rows) {
    if (row.type === "USER_INPUT") {
      openSchedule.length = 0;
    } else if (row.type === "GENERIC") {
      const isSchedule = openSchedule.shift() === true;
      const id = isSchedule ? void 0 : taskStart(row, owner2);
      if (id) jobs.set(id, -Infinity);
    } else if (row.type === "SYSTEM_MESSAGE") {
      const msg = taskNotice(row);
      if (msg?.kind === "finished") jobs.delete(msg.id);
      else if (msg?.heartbeat && jobs.has(msg.id)) {
        const stamp = Date.parse(str2(row.created_at));
        if (Number.isFinite(stamp)) jobs.set(msg.id, stamp);
      }
    } else if (row.type === "ERROR_MESSAGE" && errorAct(row) !== "stuck") {
      openSchedule.length = 0;
      jobs.clear();
    } else if (row.type === "PLANNER_RESPONSE") {
      const status2 = str2(row.status);
      if (status2 === "CANCELED") {
        openSchedule.length = 0;
        jobs.clear();
      } else if (status2 === "DONE" || status2 === "") {
        if (Array.isArray(row.tool_calls) && row.tool_calls.length > 0) {
          for (const raw of row.tool_calls) {
            const call = fields2(raw);
            const name = str2(call.name);
            if (!name) continue;
            const args = fields2(call.args);
            if (openSchedule.length < 128) openSchedule.push(name === "schedule");
            if (name !== "manage_task") continue;
            if (unquote(args.Action).toLowerCase() === "kill") jobs.delete(unquote(args.TaskId));
          }
        } else {
          openSchedule.length = 0;
        }
      }
    }
  }
  return jobs;
}
function firstRecord(read, size) {
  let first = read(0, 32 * 1024);
  if (!first.includes(10) && first.length < size) first = read(0, TAIL2);
  const end = first.indexOf(10);
  if (end < 0 && size <= TAIL2) return;
  const line = (end < 0 ? first : first.subarray(0, end)).toString("utf8").trim();
  return line ? parse2(line) : void 0;
}
function lastFinish(root, path, mtime, size, cache) {
  const cached = cache.get(path);
  if (cached && cached.mtime === mtime && cached.size === size) return cached.doneAt;
  let doneAt;
  let fd;
  try {
    fd = openChecked(dirname2(root), path);
    const stat = fstatSync4(fd);
    const readChunk = (offset, max) => {
      const len = Math.max(0, Math.min(max, stat.size - offset));
      if (!len) return Buffer.alloc(0);
      const buf = Buffer.allocUnsafe(len);
      return buf.subarray(0, readSync3(fd, buf, 0, len, offset));
    };
    const meta = firstRecord(readChunk, stat.size);
    if (!meta) return;
    const isSubagent = str2(meta.type) === "SYSTEM_MESSAGE" && !!agentSender(str2(meta.content));
    if (!isSubagent && stat.size > 0) {
      const tailOffset = Math.max(0, stat.size - TAIL2);
      const tail = readChunk(tailOffset, TAIL2);
      const skip = tailOffset && readChunk(tailOffset - 1, 1)[0] !== 10 ? tail.indexOf(10) + 1 : 0;
      const { rows } = transcriptRows(tail, skip);
      const owner2 = basename2(dirname2(dirname2(dirname2(path))));
      const rec = rows.at(-1);
      if (rec?.type === "PLANNER_RESPONSE" && !pendingTasks(rows, owner2).size) {
        const status2 = str2(rec.status);
        const calls = Array.isArray(rec.tool_calls) ? rec.tool_calls : [];
        const stamp = Date.parse(str2(rec.created_at));
        if ((status2 === "DONE" || !status2) && !calls.length && Number.isFinite(stamp)) doneAt = stamp;
      }
    }
  } catch {
    cache.delete(path);
    return void 0;
  } finally {
    if (fd !== void 0) {
      try {
        closeSync4(fd);
      } catch {
      }
    }
  }
  if (cache.size >= 256 && !cached) cache.delete(cache.keys().next().value);
  cache.set(path, { mtime, size, doneAt });
  return doneAt;
}
function sleeping(t, now) {
  return !!t.sleep && now < t.sleep.until;
}
function pending(t, now) {
  return sleeping(t, now) || t.active && (t.openCalls.length > 0 || !!t.foreground || !!t.jobs);
}
function fresh(t, now, limit) {
  if (t.sleep) return now < t.sleep.until;
  return t.active && now - t.activity <= (pending(t, now) ? limit : HELPER_FRESH);
}
function update(path, id, root, previous, now, nextMail, nextReaction, limit) {
  const info = plainFile(dirname2(root), path);
  if (!info?.isFile()) return;
  const old = now - info.mtimeMs > Math.max(STALE2, limit);
  const recover = !previous && old;
  if (old && previous && !(previous.inode === info.ino && pending(previous, now))) return;
  if (previous && previous.size === info.size && previous.inode === info.ino && previous.mtime === info.mtimeMs) return previous;
  const fd = openChecked(dirname2(root), path);
  try {
    const { size, mtimeMs: mtime, ino: inode } = fstatSync4(fd);
    const chunk = (offset2, max = TAIL2) => {
      const len = Math.max(0, Math.min(max, size - offset2));
      if (!len) return Buffer.alloc(0);
      const buf2 = Buffer.allocUnsafe(len);
      return buf2.subarray(0, readSync3(fd, buf2, 0, len, offset2));
    };
    const tail = recover ? chunk(Math.max(0, size - SLEEP_TAIL), SLEEP_TAIL) : void 0;
    if (tail && !tail.includes('"schedule"')) return;
    let t = previous;
    const reset = !t || t.inode !== inode || size < t.size;
    if (reset || !t) {
      const meta = firstRecord(chunk, size);
      if (!meta) return;
      let parent = "";
      if (str2(meta.type) === "SYSTEM_MESSAGE") {
        parent = agentSender(str2(meta.content)) ?? "";
      }
      t = {
        id,
        parent,
        root,
        offset: 0,
        size,
        inode,
        mtime,
        latest: 0,
        lastStep: -1,
        turn: 0,
        activity: 0,
        active: false,
        act: "idle",
        task: null,
        computer: 0,
        until: 0,
        openCalls: [],
        agents: /* @__PURE__ */ new Map(),
        mail: [],
        reactions: [],
        commandResults: new CommandResults(),
        doneSteps: 0,
        lastChecklistAt: 0
      };
    }
    t.mtime = mtime;
    t.size = size;
    const start = Math.max(0, size - (tail?.length ?? TAIL2));
    const offset = Math.max(t.offset, start);
    const buf = tail ? tail.subarray(offset - start) : chunk(offset);
    let pos = 0;
    if (offset > t.offset && chunk(offset - 1, 1)[0] !== 10) {
      const nl = buf.indexOf(10);
      pos = nl === -1 ? buf.length : nl + 1;
    }
    const replay = transcriptRows(buf, pos, t.lastStep);
    const replayJob = reset && !recover && [...pendingTasks(replay.rows, id).values()].some((at) => at <= now && now - at <= limit);
    const previousId = t.reactions.at(-1)?.id ?? 0;
    t.reactions = t.reactions.slice();
    for (const row of replay.rows) consume(t, row, now, nextMail, nextReaction, limit, replayJob);
    t.reactions = t.reactions.filter((r, i, list) => i >= list.length - 4 || r.handoff && r.id > previousId);
    t.lastStep = replay.lastStep;
    t.offset = offset + replay.pos;
    if (recover && !sleeping(t, now)) return;
    return t;
  } finally {
    closeSync4(fd);
  }
}
function crew(root, children, now, limit) {
  const agents = new Map(root.agents);
  for (const [id, info] of agents) {
    if (info.active && now - info.at > SPAWN_GRACE) agents.delete(id);
  }
  let lastWork = 0;
  for (const child of children) {
    const priorTurn = root.act === "done" ? child.activity <= root.activity : child.activity < root.turn;
    if (!child.activity || priorTurn && !pending(child, now)) continue;
    const event = agents.get(child.id);
    if (event && !event.active && event.at >= child.activity) continue;
    const active = fresh(child, now, limit);
    agents.set(child.id, { active, at: child.activity, ...child.cut && { cut: child.cut } });
    if (active) lastWork = Math.max(lastWork, child.activity);
  }
  const live = root.active || sleeping(root, now) || (root.act === "idle" || root.act === "done") && !!lastWork;
  const rank = !live ? 0 : lastWork ? 3 : [...agents.values()].some((info) => info.active) ? 2 : 1;
  return { root, agents, rank, latest: Math.max(root.latest, lastWork) };
}
function select(all, options, now, current, limit) {
  const byId = new Map(all.map((t) => [t.id, t]));
  const children = /* @__PURE__ */ new Map();
  const roots = [];
  for (const t of all) {
    if (options.session ? t.id === options.session : !t.parent) roots.push(t);
    if (!t.parent) continue;
    const group = children.get(t.parent) ?? [];
    group.push(t);
    children.set(t.parent, group);
  }
  for (const [id, group] of children) {
    if (byId.has(id) || options.session && options.session !== id) continue;
    const child = group.find((c) => {
      const parentTrack = byId.get(c.parent);
      const nested = !!parentTrack?.parent;
      return !nested && fresh(c, now, limit);
    });
    if (!child) continue;
    roots.push({
      id,
      root: child.root,
      latest: 0,
      mtime: 0,
      turn: 0,
      activity: 0,
      agents: /* @__PURE__ */ new Map(),
      mail: [],
      reactions: [],
      active: true,
      act: "team",
      until: 0,
      task: null,
      computer: 0,
      openCalls: []
    });
  }
  const ranked = roots.map((t) => crew(t, children.get(t.id) ?? [], now, limit)).sort((a, b) => Number(b.rank > 0) - Number(a.rank > 0) || (a.rank > 0 ? (b.root.prompted ?? 0) - (a.root.prompted ?? 0) : 0) || b.rank - a.rank || (a.rank === 3 ? Number(b.root.id === current) - Number(a.root.id === current) : 0) || b.latest - a.latest || b.root.mtime - a.root.mtime);
  return { ranked, children };
}
var idle = () => ({ act: "idle", task: null, computer: 0, helpers: [], born: 0 });
function watch(options, emit) {
  const roots = options.brains ? [...options.brains] : brainRoots(options.home);
  const limit = Math.max(HELPER_FRESH, Math.min(60 * 6e4, options.pendingMs ?? HELPER_FRESH));
  const since = sinceMarker(options.data);
  const readReceipt = receiptReader();
  const codexGuest = createCodexGuestWatcher(options.codexHome);
  const finishCache = /* @__PURE__ */ new Map();
  let pinned = "";
  const tracks = /* @__PURE__ */ new Map();
  const metaByPath = /* @__PURE__ */ new Map();
  const ids = /* @__PURE__ */ new Map();
  const seats = /* @__PURE__ */ new Map();
  const seenWorking = /* @__PURE__ */ new Set();
  const recentFinishes = /* @__PURE__ */ new Map();
  let nextSeat = 0;
  let born = 0, mail = 0, reaction = 0, lastScan = 0, lastFinishScan = 0, previous = "", current = "";
  const nextMail = () => ++mail;
  const nextReaction = () => ++reaction;
  const number = (key) => {
    if (!ids.has(key)) {
      if (ids.size >= 512) ids.delete(ids.keys().next().value ?? "");
      ids.set(key, ++born);
    }
    return ids.get(key);
  };
  const poll = () => {
    const now = Date.now();
    const scan = now - lastScan >= 1750;
    const lookback = !lastScan ? MAX_SLEEP : Math.max(STALE2, limit);
    let paths = [...tracks.keys()];
    if (scan) {
      lastScan = now;
      const asleep = paths.filter((path) => {
        const t = tracks.get(path);
        return pending(t, now);
      });
      const recent = discover(roots, now - lookback).sort((a, b) => b.mtime - a.mtime).slice(0, MAX_ACTIVE);
      for (const item of recent) metaByPath.set(item.path, { id: item.id, root: item.root });
      paths = [.../* @__PURE__ */ new Set([...asleep, ...recent.map((item) => item.path)])].slice(0, MAX_ACTIVE);
      for (const [path, track] of tracks) {
        if (paths.includes(path)) continue;
        if (paths.length < MAX_ACTIVE && pending(track, now)) paths.push(path);
        else {
          tracks.delete(path);
          metaByPath.delete(path);
        }
      }
    }
    if (options.parallel?.() && now - lastFinishScan >= FINISH_SCAN_MS) {
      lastFinishScan = now;
      const finished = discover(roots, now - MAX_SLEEP).sort((a, b) => b.mtime - a.mtime).slice(0, MAX_ACTIVE);
      const seenIds = /* @__PURE__ */ new Set();
      for (const item of finished) {
        seenIds.add(item.id);
        const doneAt = lastFinish(item.root, item.path, item.mtime, item.size, finishCache);
        if (doneAt !== void 0) recentFinishes.set(item.id, { root: item.root, doneAt });
        else recentFinishes.delete(item.id);
      }
      for (const id of recentFinishes.keys()) {
        if (!seenIds.has(id)) recentFinishes.delete(id);
      }
    }
    for (const path of paths) {
      const meta = metaByPath.get(path);
      if (!meta) {
        tracks.delete(path);
        continue;
      }
      try {
        const t = update(path, meta.id, meta.root, tracks.get(path), now, nextMail, nextReaction, limit);
        if (!t) {
          tracks.delete(path);
          continue;
        }
        tracks.set(path, t);
      } catch {
        const old = tracks.get(path);
        if (!old || !pending(old, now) || !fresh(old, now, limit)) tracks.delete(path);
      }
    }
    const items = (t) => [...t.openCalls, ...t.jobs?.values() ?? []];
    const requests = [];
    const eligible = (t) => options.session ? t.id === options.session : !t.parent;
    for (const t of tracks.values()) {
      if (eligible(t) && t.active) {
        for (const c of items(t)) if (c.guest) requests.push(c.guest);
      }
    }
    const ended = [...tracks.values()].flatMap((t) => {
      const closed = eligible(t) ? t.guestEnds ?? [] : [];
      delete t.guestEnds;
      return closed;
    });
    const byCall = codexGuest.poll(requests, now, ended);
    const guestMap = /* @__PURE__ */ new Map();
    for (const t of tracks.values()) {
      for (const c of items(t)) {
        if (!c.guest) continue;
        const g = byCall.get(c.guest.key);
        if (g && g.latest > (c.activeAt ?? c.since)) {
          c.activeAt = g.latest;
          t.activity = Math.max(t.activity, g.latest);
        }
      }
      const checks = t.peekChecks;
      if (checks) {
        delete t.peekChecks;
        t.reactions = t.reactions.filter((event) => {
          const check = checks.get(event.id);
          if (!check) return true;
          if (!t.jobs?.size || !check.targets.some((c) => check.at - (c.activeAt ?? c.since) <= limit)) return false;
          if (t.active) t.peekUntil = Math.max(t.peekUntil ?? 0, now + CLIP_MS);
          return true;
        });
      }
      const expired = (c) => now - (c.activeAt ?? c.since) > limit;
      for (const call of t.openCalls) {
        if (call.guest && expired(call)) delete call.guest;
      }
      if (t.openCalls.length && t.openCalls.every(expired)) {
        t.openCalls = [];
        delete t.foreground;
        delete t.question;
        if (!t.jobs && !t.sleep && now - t.activity > limit) {
          t.active = false;
          t.act = "idle";
          t.until = 0;
        }
      }
      if (t.jobs) {
        for (const [jobId, info] of t.jobs) {
          if (expired(info)) {
            t.jobs.delete(jobId);
            if (t.shell !== "failed") t.shell = "stopped";
          }
        }
        if (!t.jobs.size) {
          delete t.jobs;
          delete t.waitingOnJobs;
          delete t.peekUntil;
          t.commandResults.resetBatch();
          t.shellUntil = now + SHELL_RESULT_MS;
          if (!t.openCalls.length && !t.sleep && now - t.activity > limit) {
            t.active = false;
            t.act = "idle";
            t.until = 0;
          }
        }
      }
      if (t.shellUntil && now >= t.shellUntil) {
        delete t.shell;
        delete t.shellUntil;
      }
      if (t.sleep && now >= t.sleep.until) delete t.sleep;
      if (!t.active || !eligible(t)) continue;
      for (const c of items(t)) {
        const g = c.guest && byCall.get(c.guest.key);
        if (!g || !c.guest) continue;
        const group = guestMap.get(t.id) ?? [];
        group.push({ key: c.guest.key, activity: g.activity });
        guestMap.set(t.id, group);
      }
    }
    const all = [...tracks.values()].filter((t) => now - t.latest <= STALE2 || pending(t, now) && fresh(t, now, limit));
    pinned = options.pinCurrent?.() ? pinned || current : "";
    const { ranked, children } = select(all, options, now, current, limit);
    const selected = pinned ? ranked.find((c) => c.root.id === pinned) : ranked[0];
    current = selected?.root.id ?? "";
    const activity = ({ root, agents, rank }) => {
      let act = root.act;
      if (root.until && now >= root.until) act = root.active ? "think" : "idle";
      if (!previous && act === "done") {
        root.until = now;
        act = "idle";
      }
      if (!previous) {
        root.mail = [];
        root.reactions = [];
      }
      const helpers = [];
      const tiny = [];
      const cut = [];
      for (const [key2, info] of agents) {
        if (!info.active && !info.cut) continue;
        const id = number(key2);
        if (info.cut) cut.push({ id, how: info.cut });
        if (!info.active || rank < 2) continue;
        helpers.push(id);
        for (const child of children.get(key2) ?? []) {
          if (fresh(child, now, limit) && child.activity >= root.turn) tiny.push({ id: number(child.id), of: id });
        }
      }
      if (helpers.length && (act === "think" || act === "ponder" || act === "idle" || act === "done")) act = "team";
      const isPersistent = !!root.sleep && now < root.sleep.until;
      if (isPersistent) act = "sleep";
      else if (root.jobs?.size && root.waitingOnJobs && !root.openCalls.length && !helpers.length && now >= Math.max(root.handoffUntil ?? 0, root.peekUntil ?? 0) && (act === "think" || act === "idle")) {
        act = "sleep";
      }
      const notes = root.mail.map(({ id, way, target }) => ({ id, way, ...target && { to: number(target) } }));
      return {
        act,
        task: act === "idle" || act === "sleep" ? null : root.task,
        computer: root.computer,
        born,
        ...isPersistent && { persistent: true },
        helpers: helpers.sort((a, b) => a - b),
        cut,
        tiny,
        mail: notes,
        ...root.reactions.length && { reactions: root.reactions },
        isCompacted: root.compacted,
        shell: root.jobs ? "running" : root.shell,
        spent: act === "spent" ? root.spent : void 0,
        ...root.question && { question: true }
      };
    };
    const doing = selected ? activity(selected) : idle();
    const appendGuests = (desks, hostId, hostSeat) => {
      for (const g of guestMap.get(hostId) ?? []) {
        const key2 = hostId + ":codex:" + g.key;
        const seat = seats.get(key2)?.seat ?? ++nextSeat;
        seats.set(key2, { seat, fromWork: true });
        desks.set(key2, { ...g.activity, seat, guest: true, hostSeat });
      }
    };
    if (options.parallel?.()) {
      const rankedIds = /* @__PURE__ */ new Set();
      const candidates = /* @__PURE__ */ new Map();
      for (const { root, rank } of ranked) {
        rankedIds.add(root.id);
        if (rank > 0) {
          seenWorking.add(root.id);
        } else if (root.doneAt !== void 0) {
          candidates.set(root.id, { root: root.root, doneAt: root.doneAt });
        }
      }
      for (const [id, info] of recentFinishes) {
        if (rankedIds.has(id) || candidates.has(id)) continue;
        if (options.session && id !== options.session) continue;
        candidates.set(id, info);
      }
      const unreadList = [];
      for (const [id, { root: brainRoot, doneAt }] of candidates) {
        if (doneAt < since) continue;
        const receipt = readReceipt(brainRoot, id, now);
        const isUnread = receipt ? receipt.markedUnread || receipt.viewMs < doneAt : seenWorking.has(id);
        if (isUnread) unreadList.push({ id, doneAt });
      }
      unreadList.sort((a, b) => b.doneAt - a.doneAt);
      const unreadIds = new Set(unreadList.slice(0, MAX_UNREAD).map((u) => u.id));
      const desks = /* @__PURE__ */ new Map();
      const add = (id, state, isUnread, fromWork) => {
        const seat = seats.get(id)?.seat ?? ++nextSeat;
        seats.set(id, { seat, fromWork });
        desks.set(id, { ...state, seat, ...isUnread && { unread: true } });
        return seat;
      };
      for (const group of ranked) {
        const { root, rank } = group;
        const ending = !root.active && seats.get(root.id)?.fromWork && root.until > now && (root.act === "done" || now - root.activity < (root.act === "spent" ? 12e3 : FINISH_MS));
        if (rank || ending) {
          const hostSeat = add(root.id, group === selected ? doing : activity(group), !rank && unreadIds.has(root.id), true);
          if (rank) appendGuests(desks, root.id, hostSeat);
        }
      }
      for (const id of unreadIds) {
        if (desks.has(id) || options.session && id !== options.session) continue;
        add(id, idle(), true, false);
      }
      for (const id of seats.keys()) if (!desks.has(id)) seats.delete(id);
      if (!pinned) doing.desks = [...desks.values()].sort((a, b) => a.seat - b.seat);
      else if (desks.has(pinned)) {
        const host = desks.get(pinned);
        doing.desks = [host, ...[...desks.values()].filter((d) => d.guest && d.hostSeat === host.seat)];
      }
      if (!doing.desks?.length) delete doing.persistent;
    } else if (selected && guestMap.has(selected.root.id)) {
      const desks = /* @__PURE__ */ new Map();
      const hostSeat = seats.get(selected.root.id)?.seat ?? ++nextSeat;
      seats.set(selected.root.id, { seat: hostSeat, fromWork: true });
      desks.set(selected.root.id, { ...doing, seat: hostSeat });
      appendGuests(desks, selected.root.id, hostSeat);
      for (const id of seats.keys()) if (!desks.has(id)) seats.delete(id);
      doing.desks = [...desks.values()].sort((a, b) => a.seat - b.seat);
    } else {
      seats.clear();
    }
    if (selected && doing.desks?.some((d) => d.guest)) doing.selectedSeat = seats.get(selected.root.id)?.seat;
    const key = JSON.stringify(doing);
    if (previous !== key) {
      previous = key;
      emit(doing);
    }
  };
  poll();
  const timer = setInterval(poll, POLL);
  return () => clearInterval(timer);
}

// src/live-view.ts
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join as join5 } from "node:path";
import { randomUUID } from "node:crypto";
function serveCrew(runtime2, frame, onOpen, onClose) {
  const prefix = "/" + randomUUID() + "/";
  const files = /* @__PURE__ */ new Map([
    ["index.html", "text/html"],
    ["style.css", "text/css"],
    ["web.js", "text/javascript"],
    ["mark.svg", "image/svg+xml"]
  ]);
  let host = "", lastSeen = Date.now();
  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Content-Security-Policy", "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    const name = req.url?.startsWith(prefix) ? req.url.slice(prefix.length) : "";
    if (req.method !== "GET" || req.headers.host !== host || !(files.has(name) || name === "state")) {
      res.writeHead(404).end();
      return;
    }
    if (name === "state") {
      lastSeen = Date.now();
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(frame()));
      return;
    }
    try {
      const file2 = readFileSync(join5(runtime2, name), "utf8");
      res.writeHead(200, { "Content-Type": files.get(name) + "; charset=utf-8" });
      res.end(name === "index.html" ? file2.replace("connect-src 'none'", "connect-src 'self'").replace("<body>", "<body data-live>") : file2);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.on("error", onClose);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") return onClose();
    host = "127.0.0.1:" + address.port;
    onOpen("http://" + host + prefix + "index.html");
  });
  const timer = setInterval(() => {
    if (Date.now() - lastSeen > 125e3) onClose();
  }, 5e3);
  server.on("close", () => clearInterval(timer));
  return server;
}

// src/plugin.ts
var file = fileURLToPath(import.meta.url);
var runtime = dirname3(file);
var home = resolve3(process.env.ANTIGRAVITY_HOME || join6(homedir3(), ".gemini", "antigravity"));
var data = resolve3(process.env.PLUGIN_DATA || join6(home, "plugin_data", "busy-clawd-for-antigravity"));
var lock = join6(data, "crew.pid");
var status = join6(data, "crew.json");
var paused = join6(data, "paused");
var mode = process.argv.at(-1);
var os = process.platform;
function remove(path) {
  try {
    unlinkSync(path);
  } catch {
  }
}
function owner() {
  try {
    return Number(readFileSync2(lock, "utf8"));
  } catch {
    return 0;
  }
}
function running() {
  const pid = owner();
  if (!Number.isSafeInteger(pid) || pid < 1) {
    return Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 1e4;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code !== "ESRCH";
  }
}
function launch() {
  if (mode !== "session" && mode !== "prompt") return;
  if (process.env.SSH_CONNECTION || os === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return;
  if (os !== "darwin" && os !== "linux" && os !== "win32") return;
  if (mode === "session") remove(paused);
  if (existsSync(paused) || running()) return;
  const child = spawn(process.execPath, [file, "worker"], {
    cwd: runtime,
    detached: true,
    stdio: "ignore",
    windowsHide: true
  });
  child.unref();
  process.exit(0);
}
function worker() {
  mkdirSync2(data, { recursive: true, mode: 448 });
  if (existsSync(paused) || running()) return;
  const stale = owner();
  if (existsSync(lock) && !running() && owner() === stale) remove(lock);
  try {
    writeFileSync2(lock, String(process.pid), { flag: "wx", mode: 384 });
  } catch (err) {
    if (err.code === "EEXIST") return;
    throw err;
  }
  process.on("exit", () => {
    if (owner() === process.pid) {
      remove(status);
      remove(lock);
    }
  });
  const exit = () => process.exit(0);
  process.on("SIGINT", exit);
  process.on("SIGTERM", exit);
  const quit = () => {
    if (owner() === process.pid) writeFileSync2(paused, "", { mode: 384 });
    exit();
  };
  let state = { act: "idle", task: null, computer: 0, helpers: [], born: 0 };
  let display = "starting", drawn = 0, mains = 0, halos = 0, latest = Date.now(), previous = "";
  let placement;
  let send = (_doing) => {
  };
  let retryStatus = false;
  const report = () => {
    if (owner() !== process.pid) exit();
    const agents = state.desks?.reduce((n, d) => n + d.helpers.length, 0) ?? state.helpers.length;
    const unread = state.desks?.filter((d) => d.unread).length ?? 0;
    const sleeping2 = state.desks?.filter((d) => d.act === "sleep").length ?? Number(state.act === "sleep");
    const json = JSON.stringify({ pid: process.pid, display, act: state.act, agents, drawn, mains, halos, sleeping: sleeping2, unread, placement });
    retryStatus = false;
    if (previous === json) return;
    const temp = status + "." + process.pid + ".tmp";
    try {
      writeFileSync2(temp, json, { flag: "wx", mode: 384 });
      renameSync(temp, status);
      previous = json;
    } catch {
      remove(temp);
      retryStatus = true;
    }
  };
  setInterval(() => {
    if (!existsSync(file) || owner() !== process.pid || !state.desks?.length && state.act !== "sleep" && Date.now() - latest > 30 * 6e4) exit();
    if (retryStatus) report();
  }, 5e3);
  let pinned = false, parallel = false;
  const overlay = (os === "darwin" || os === "win32") && process.env.BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY !== "browser";
  watch({
    brains: brainRoots(process.env.ANTIGRAVITY_HOME),
    data,
    pinCurrent: () => pinned,
    pendingMs: 30 * 6e4,
    parallel: () => parallel
  }, (d) => {
    state = d;
    latest = Date.now();
    report();
    send(d);
  });
  function browser() {
    display = "browser";
    send = () => {
    };
    report();
    serveCrew(runtime, () => state, (url) => {
      const [cmd, ...args] = os === "darwin" ? ["/usr/bin/open", "-g", url] : os === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
      const opener = spawn(cmd, args, { stdio: "ignore", windowsHide: true });
      opener.on("error", exit);
      opener.on("exit", (code) => {
        if (code) exit();
      });
    }, quit);
  }
  if (!overlay) return browser();
  function acknowledge(ack) {
    if (!ack || typeof ack !== "object") return;
    if (ack.quit === true) quit();
    if (typeof ack.pin === "boolean") pinned = ack.pin;
    if (typeof ack.parallel === "boolean") parallel = ack.parallel;
    if (ack.ready === true) {
      display = "overlay";
    }
    if (Number.isInteger(ack.helpers)) drawn = ack.helpers;
    if (Number.isInteger(ack.mains)) mains = ack.mains;
    if (Number.isInteger(ack.halos)) halos = ack.halos;
    if (["hidden", "permission", "estimated", "measured", "holding", "settings"].includes(ack.placement)) placement = ack.placement;
    report();
  }
  if (os === "win32") {
    const winExe = join6(runtime, "BusyClawdForAntigravity.exe");
    const isTest = process.env.BUSY_CLAWD_FOR_ANTIGRAVITY_TEST === "1";
    const winArgs = ["--plugin-bridge", "--runtime", runtime, "--data", data];
    if (isTest) winArgs.push("--test");
    const startHost = () => spawn(winExe, winArgs, {
      cwd: runtime,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"]
    });
    const unavailable = () => {
      if (isTest) {
        display = "failed";
        report();
        return process.exit(1);
      }
      browser();
    };
    let child;
    try {
      child = startHost();
    } catch {
      return unavailable();
    }
    let phase = "starting";
    const killChild = () => {
      try {
        child.kill();
      } catch {
      }
    };
    const finish = () => {
      if (phase === "fallback") return;
      if (phase === "ready") return exit();
      phase = "fallback";
      clearTimeout(deadline);
      process.off("exit", killChild);
      killChild();
      unavailable();
    };
    const deadline = setTimeout(finish, 2e4);
    process.on("exit", killChild);
    child.on("error", finish);
    child.on("close", finish);
    child.stdin.on("error", finish);
    const lines = createInterface({ input: child.stdout });
    lines.on("error", finish);
    lines.on("line", (line) => {
      if (phase === "fallback") return;
      let ack;
      try {
        ack = JSON.parse(line);
      } catch {
        return;
      }
      if (ack?.ready === true) {
        phase = "ready";
        clearTimeout(deadline);
      }
      acknowledge(ack);
    });
    send = (d) => {
      if (phase === "fallback") return;
      if (!child.stdin.writable) return finish();
      try {
        child.stdin.write(JSON.stringify(d) + "\n");
      } catch {
        finish();
      }
    };
    send(state);
    return;
  }
  const channel = mkdtempSync("/private/tmp/busy-clawd-for-antigravity.");
  const address = join6(channel, "crew");
  const cleanup = () => {
    remove(address);
    try {
      rmdirSync(channel);
    } catch {
    }
  };
  process.on("exit", cleanup);
  let connected = false;
  const server = createServer2((socket) => {
    if (connected) return socket.destroy();
    connected = true;
    server.close();
    cleanup();
    process.off("exit", cleanup);
    socket.on("error", exit);
    socket.on("close", exit);
    createInterface({ input: socket }).on("line", (line) => {
      let ack;
      try {
        ack = JSON.parse(line);
      } catch {
        return;
      }
      if (ack?.ready) clearTimeout(timeout);
      acknowledge(ack);
    });
    send = (d) => {
      if (socket.writable) socket.write(JSON.stringify(d) + "\n");
    };
    send(state);
  });
  const timeout = setTimeout(exit, 15e3);
  server.on("error", exit);
  server.listen(address, () => {
    const args = ["-g", "-n", join6(runtime, "Busy Clawd for Antigravity.app"), "--args", "--plugin-bridge", address];
    if (process.env.BUSY_CLAWD_FOR_ANTIGRAVITY_TEST === "1") args.push("--test");
    const launcher = spawn("/usr/bin/open", args, { stdio: "ignore" });
    launcher.on("error", exit);
    launcher.on("exit", (code) => {
      if (code && !connected) exit();
    });
  });
}
if (mode === "worker") worker();
else launch();
