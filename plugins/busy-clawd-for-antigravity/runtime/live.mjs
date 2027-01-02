// src/plugin.ts
import { spawn } from "node:child_process";
import { existsSync, mkdirSync as mkdirSync2, mkdtempSync, readFileSync as readFileSync2, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync as writeFileSync2 } from "node:fs";
import { createServer as createServer2 } from "node:net";
import { homedir as homedir2 } from "node:os";
import { dirname as dirname3, join as join5, resolve as resolve2 } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

// src/events.ts
import { closeSync as closeSync3, fstatSync as fstatSync3, readSync as readSync2, readdirSync } from "node:fs";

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
import { homedir } from "node:os";
import { dirname as dirname2, join as join3, resolve } from "node:path";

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

// src/receipts.ts
import { closeSync as closeSync2, fstatSync as fstatSync2, lstatSync as lstatSync2, mkdirSync, readSync, writeFileSync } from "node:fs";
import { dirname, join as join2 } from "node:path";
var MAX_BYTES = 64 * 1024;
var CACHE_TTL = 700;
var MAX_CACHE = 256;
var VIEW_TIME_RE = /last_user_view_time:\s*\{\s*seconds:\s*(\d+)(?:\s+nanos:\s*(\d+))?\s*\}/;
var MARKED_UNREAD_RE = /marked_as_unread:\s*(true|false)/;
var ARCHIVED_RE = /\barchived:\s*(true|false)\b/;
function receiptReader() {
  const cache = /* @__PURE__ */ new Map();
  return (brainRoot, id, now) => {
    const path = join2(dirname(brainRoot), "annotations", id + ".pbtxt");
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
      const stat = fstatSync2(fd);
      if (stat.isFile() && stat.size <= MAX_BYTES) {
        const buf = Buffer.allocUnsafe(stat.size);
        const n = readSync(fd, buf, 0, stat.size, 0);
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
          closeSync2(fd);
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
    const marker = join2(dataDir, "parallel-since");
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
var STALE = 10 * 6e4;
var MAX_SLEEP = 12 * 60 * 6e4;
var FINISH_SCAN_MS = 1e4;
var MAX_UNREAD = 6;
var SLEEP_TAIL = 64 * 1024;
var TAIL = 512 * 1024;
var MAX_ACTIVE = 48;
var SPAWN_GRACE = 3e4;
var HELPER_FRESH = 12e4;
var FINISH_MS = 4400;
var SHELL_RESULT_MS = 5500;
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var SENDER_UUID_RE = /\bsender=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i;
var SUBAGENT_ID_RE = /"conversationId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i;
var BG_TASK_ID_RE = /Tool is running as a background task with task id:\s*([^\s\r\n]+)/;
var BG_TASK_DONE_RE = /Task id "([^"]+)" finished with result:/;
var BG_TASK_SENDER_RE = /\bsender=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/task-\d+)\b/i;
var EXIT_CODE_RE = /Command exited with code (-?\d+)/;
function brainRoots(home2) {
  const custom = home2 || process.env.ANTIGRAVITY_HOME;
  if (custom) return [join3(resolve(custom), "brain")];
  const base = join3(homedir(), ".gemini");
  return [
    join3(base, "antigravity", "brain"),
    join3(base, "antigravity-ide", "brain"),
    join3(base, "antigravity-cli", "brain")
  ];
}
var fields = (value) => value && typeof value === "object" ? value : {};
var str = (value) => typeof value === "string" ? value : "";
var parse = (line) => {
  try {
    return fields(JSON.parse(line));
  } catch {
    return {};
  }
};
function unquote(value) {
  const s = str(value).trim();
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
    const call = fields(raw);
    if (str(call.name) !== "schedule") continue;
    const args = fields(call.args);
    const dur = parseNum(args.DurationSeconds);
    if (dur !== void 0 && dur >= 5 && dur * 1e3 <= MAX_SLEEP && at + dur * 1e3 > now) {
      return { id: stepId, until: at + Math.round(dur * 1e3) };
    }
  }
  return void 0;
}
function consume(t, record, now, nextMail, nextReaction) {
  const type = str(record.type);
  if (!type) return;
  const status2 = str(record.status);
  const stamp = Date.parse(str(record.created_at));
  const time = Number.isFinite(stamp) ? Math.min(stamp, now) : t.mtime;
  const calls = Array.isArray(record.tool_calls) ? record.tool_calls : [];
  const sleep = type === "PLANNER_RESPONSE" && status2 === "DONE" && calls.length > 0 && Number.isFinite(stamp) && stamp <= now ? scheduleSleep(calls, String(record.step_index ?? time), time, now) : void 0;
  if (t.sleep && !sleep) {
    const wakes = type === "USER_INPUT" || type === "SYSTEM_MESSAGE" || type === "ERROR_MESSAGE" || type === "PLANNER_RESPONSE" && (status2 === "CANCELED" || calls.some((raw) => {
      const kind = classifyTool(str(fields(raw).name));
      return kind !== "ignore" && kind !== "sleep";
    }));
    if (wakes) delete t.sleep;
  }
  if (now - time > STALE && !sleep) return;
  t.latest = Math.max(t.latest, time);
  const clearCalls = () => {
    t.openCalls = [];
    delete t.question;
    delete t.foreground;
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
  const react = (kind, mini = false) => {
    if (now - time < 2500) t.reactions = [...t.reactions.slice(-3), { id: nextReaction(), kind, mini }];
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
      clearCalls();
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
        let strongest;
        let hasNonSleepWork = false;
        for (const raw of calls) {
          const call = fields(raw);
          const name = str(call.name);
          if (!name) continue;
          const args = fields(call.args);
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
          if (t.openCalls.length < 128) t.openCalls.push({ kind, isCommand, runCommand, command });
          if (runCommand) t.foreground = true;
          if (kind === "question") t.question = "ask";
          if (name === "send_message") {
            const recipient = unquote(args.Recipient);
            if (UUID_RE.test(recipient)) send("out", recipient);
          }
          if (name === "exit_plan_mode") {
            react("blueprint");
          } else if (name === "enter_plan_mode") {
            react("review");
          } else if (name === "update_steps") {
            const steps = parseSteps(args.steps);
            if (steps && steps.length >= 2) {
              const doneCount = steps.filter((s) => str(fields(s).status) === "done").length;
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
          show("done", FINISH_MS, !!activeSleep);
          if (activeSleep) t.sleep = activeSleep;
          else t.doneAt = time;
        }
      }
      break;
    }
    case "GENERIC": {
      const popped = t.openCalls.shift();
      delete t.question;
      if (!t.openCalls.some((c) => c.isCommand)) delete t.foreground;
      const content = str(record.content);
      if (content.includes("Created the following subagent")) {
        const match = SUBAGENT_ID_RE.exec(content);
        if (match) agent(match[1], "started");
      }
      const bgMatch = BG_TASK_ID_RE.exec(content);
      if (status2 === "RUNNING" || bgMatch) {
        if (!t.jobs) {
          t.jobs = /* @__PURE__ */ new Map();
          delete t.shell;
          delete t.shellUntil;
          t.commandResults.resetBatch();
        }
        const jobId = bgMatch ? bgMatch[1] : String(record.step_index ?? time);
        if (t.jobs.size < 64 || t.jobs.has(jobId)) {
          t.jobs.set(jobId, { since: time, command: popped?.command });
        }
      } else if (popped?.runCommand) {
        const exitCode = parseNum(record.exit_code);
        const result = status2 === "CANCELED" ? "stopped" : status2 === "ERROR" || exitCode !== void 0 && exitCode !== 0 ? "failed" : "completed";
        if (result === "failed" && !t.jobs) {
          t.shell = "failed";
          t.shellUntil = time + SHELL_RESULT_MS;
        }
        const kind = t.commandResults.finish({ command: popped.command }, result, time, false, true);
        if (kind) react(kind, false);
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
      const content = str(record.content);
      if (content.includes("[plan review]") || content.includes("[plan review due]")) {
        react("review");
        if (!t.active) show("ponder");
      }
      if (content.includes("BROWSER_HOST_FACTS")) {
        react("shutter");
      }
      const taskDone = BG_TASK_DONE_RE.exec(content) ?? BG_TASK_SENDER_RE.exec(content);
      if (taskDone) {
        const taskId = taskDone[1];
        const job = t.jobs?.get(taskId);
        if (job && t.jobs) {
          t.jobs.delete(taskId);
          t.activity = time;
          const codeMatch = EXIT_CODE_RE.exec(content);
          const result = codeMatch ? Number(codeMatch[1]) === 0 ? "completed" : "failed" : /timed out|killed|canceled|cancelled|abort/i.test(content) ? "stopped" : /failed|error/i.test(content) ? "failed" : "completed";
          if (result === "failed" || !t.shell || t.shell === "completed") t.shell = result;
          const last = t.jobs.size === 0;
          const kind = t.commandResults.finish({ command: job.command }, result, time, true, last);
          if (kind) react(kind, true);
          if (last) {
            delete t.jobs;
            t.shellUntil = time + SHELL_RESULT_MS;
          }
        }
        break;
      }
      const match = SENDER_UUID_RE.exec(content);
      if (match) {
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
      const errText = str(record.error) || str(record.content);
      if (/RESOURCE_EXHAUSTED|quota|rate.?limit|usage limit|\b429\b/i.test(errText)) {
        t.spent = { how: "slump", from: time, isAtDesk: !!t.task };
        show("spent", STALE);
      } else if (/attempt \d|No capacity|\b503\b|Unavailable|tls|timeout/i.test(errText)) {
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
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || !UUID_RE.test(entry.name)) continue;
        const path = join3(root, entry.name, ".system_generated", "logs", "transcript.jsonl");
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
function lastFinish(root, path, mtime, size, cache) {
  const cached = cache.get(path);
  if (cached && cached.mtime === mtime && cached.size === size) return cached.doneAt;
  let doneAt;
  let fd;
  try {
    fd = openChecked(dirname2(root), path);
    const stat = fstatSync3(fd);
    const readChunk = (offset, max) => {
      const len = Math.max(0, Math.min(max, stat.size - offset));
      if (!len) return Buffer.alloc(0);
      const buf = Buffer.allocUnsafe(len);
      return buf.subarray(0, readSync2(fd, buf, 0, len, offset));
    };
    const first = readChunk(0, 32 * 1024);
    const nl = first.indexOf(10);
    const firstLine = (nl >= 0 ? first.subarray(0, nl) : first).toString("utf8");
    const meta = parse(firstLine);
    const isSubagent = str(meta.type) === "SYSTEM_MESSAGE" && SENDER_UUID_RE.test(str(meta.content));
    if (!isSubagent && stat.size > 0) {
      const tailOffset = Math.max(0, stat.size - SLEEP_TAIL);
      const tail = readChunk(tailOffset, SLEEP_TAIL);
      let end = tail.lastIndexOf(10);
      while (end > 0) {
        const prev = tail.lastIndexOf(10, end - 1);
        const start = prev === -1 ? tailOffset > 0 ? -1 : 0 : prev + 1;
        if (start < 0) break;
        const line = tail.toString("utf8", start, end).trim();
        if (line) {
          const rec = parse(line);
          const status2 = str(rec.status);
          const calls = Array.isArray(rec.tool_calls) ? rec.tool_calls : [];
          if (str(rec.type) === "PLANNER_RESPONSE" && (status2 === "DONE" || status2 === "") && calls.length === 0) {
            const stamp = Date.parse(str(rec.created_at));
            if (Number.isFinite(stamp)) doneAt = stamp;
          }
          break;
        }
        end = prev;
      }
    }
  } catch {
    cache.delete(path);
    return void 0;
  } finally {
    if (fd !== void 0) {
      try {
        closeSync3(fd);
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
  const old = now - info.mtimeMs > STALE;
  const recover = !previous && old;
  if (old && previous && !(previous.inode === info.ino && pending(previous, now) && fresh(previous, now, limit))) return;
  if (previous && previous.size === info.size && previous.inode === info.ino && previous.mtime === info.mtimeMs) return previous;
  const fd = openChecked(dirname2(root), path);
  try {
    const { size, mtimeMs: mtime, ino: inode } = fstatSync3(fd);
    const chunk = (offset2, max = TAIL) => {
      const len = Math.max(0, Math.min(max, size - offset2));
      if (!len) return Buffer.alloc(0);
      const buf2 = Buffer.allocUnsafe(len);
      return buf2.subarray(0, readSync2(fd, buf2, 0, len, offset2));
    };
    const tail = recover ? chunk(Math.max(0, size - SLEEP_TAIL), SLEEP_TAIL) : void 0;
    if (tail && !tail.includes('"schedule"')) return;
    let t = previous;
    if (!t || t.inode !== inode || size < t.size) {
      let first = chunk(0, 32 * 1024);
      if (!first.includes(10) && first.length < size) first = chunk(0);
      const end = first.indexOf(10);
      const firstLine = end >= 0 ? first.toString("utf8", 0, end) : first.toString("utf8");
      if (!firstLine.trim()) return;
      const meta = parse(firstLine);
      let parent = "";
      if (str(meta.type) === "SYSTEM_MESSAGE") {
        const match = SENDER_UUID_RE.exec(str(meta.content));
        if (match) parent = match[1];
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
    const start = Math.max(0, size - (tail?.length ?? TAIL));
    const offset = Math.max(t.offset, start);
    const buf = tail ? tail.subarray(offset - start) : chunk(offset);
    let pos = 0;
    if (offset > t.offset) {
      const nl = buf.indexOf(10);
      pos = nl === -1 ? buf.length : nl + 1;
    }
    for (let end; (end = buf.indexOf(10, pos)) !== -1; pos = end + 1) {
      const rec = parse(buf.toString("utf8", pos, end));
      const step = parseNum(rec.step_index);
      if (step !== void 0) {
        if (step <= t.lastStep) {
          t.offset = offset + end + 1;
          continue;
        }
        t.lastStep = step;
      }
      consume(t, rec, now, nextMail, nextReaction);
      t.offset = offset + end + 1;
    }
    if (recover && !sleeping(t, now)) return;
    return t;
  } finally {
    closeSync3(fd);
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
      computer: 0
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
    const lookback = !lastScan ? MAX_SLEEP : STALE;
    let paths = [...tracks.keys()];
    if (scan) {
      lastScan = now;
      const asleep = paths.filter((path) => {
        const t = tracks.get(path);
        return sleeping(t, now) && fresh(t, now, limit);
      });
      const recent = discover(roots, now - lookback).sort((a, b) => b.mtime - a.mtime).slice(0, MAX_ACTIVE);
      for (const item of recent) metaByPath.set(item.path, { id: item.id, root: item.root });
      paths = [.../* @__PURE__ */ new Set([...asleep, ...recent.map((item) => item.path)])].slice(0, MAX_ACTIVE);
      for (const [path, track] of tracks) {
        if (paths.includes(path)) continue;
        if (paths.length < MAX_ACTIVE && pending(track, now) && fresh(track, now, limit)) paths.push(path);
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
        if (t.jobs) {
          for (const [jobId, info] of t.jobs) {
            if (now - info.since > limit) {
              t.jobs.delete(jobId);
              if (t.shell !== "failed") t.shell = "stopped";
            }
          }
          if (!t.jobs.size) {
            delete t.jobs;
            delete t.shell;
            t.commandResults.resetBatch();
          }
        }
        if (t.shellUntil && now >= t.shellUntil) {
          delete t.shell;
          delete t.shellUntil;
        }
        if (t.sleep && now >= t.sleep.until) delete t.sleep;
        tracks.set(path, t);
      } catch {
        tracks.delete(path);
      }
    }
    const all = [...tracks.values()].filter((t) => now - t.latest <= STALE || pending(t, now) && fresh(t, now, limit));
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
      };
      for (const group of ranked) {
        const { root, rank } = group;
        const ending = !root.active && seats.get(root.id)?.fromWork && root.until > now && now - root.activity < (root.act === "spent" ? 12e3 : FINISH_MS);
        if (rank || ending) {
          add(root.id, group === selected ? doing : activity(group), !rank && unreadIds.has(root.id), true);
        }
      }
      for (const id of unreadIds) {
        if (desks.has(id) || options.session && id !== options.session) continue;
        add(id, idle(), true, false);
      }
      for (const id of seats.keys()) if (!desks.has(id)) seats.delete(id);
      if (!pinned) doing.desks = [...desks.values()].sort((a, b) => a.seat - b.seat);
      else if (desks.has(pinned)) doing.desks = [desks.get(pinned)];
      if (!doing.desks?.length) delete doing.persistent;
    }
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
import { join as join4 } from "node:path";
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
      const file2 = readFileSync(join4(runtime2, name), "utf8");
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
var home = resolve2(process.env.ANTIGRAVITY_HOME || join5(homedir2(), ".gemini", "antigravity"));
var data = resolve2(process.env.PLUGIN_DATA || join5(home, "plugin_data", "busy-clawd-for-antigravity"));
var lock = join5(data, "crew.pid");
var status = join5(data, "crew.json");
var paused = join5(data, "paused");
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
    const winExe = join5(runtime, "BusyClawdForAntigravity.exe");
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
  const address = join5(channel, "crew");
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
    const args = ["-g", "-n", join5(runtime, "Busy Clawd for Antigravity.app"), "--args", "--plugin-bridge", address];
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
