import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve('plugins/busy-clawd-for-antigravity')
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'))

test('the plugin ships a valid Antigravity manifest and root hooks.json', () => {
  const plugin = json(join(root, 'plugin.json'))
  const pkg = json('package.json')
  assert.equal(plugin.name, 'busy-clawd-for-antigravity')
  assert.equal(plugin.displayName, 'Busy Clawd for Antigravity')
  assert.equal(plugin.version, pkg.version)
  assert.equal(pkg.name, plugin.name)
  assert.ok(pkg.bin[plugin.name])
  assert.equal(plugin.repository, 'https://github.com/KaguraSayuki/' + plugin.name)
  assert.ok(existsSync(join(root, plugin.logo)))
  assert.ok(existsSync(join(root, 'skills/busy-clawd-for-antigravity/SKILL.md')))

  // Antigravity requires hooks.json directly at the plugin root.
  assert.equal(existsSync(join(root, 'hooks/hooks.json')), false)
  const hooks = json(join(root, 'hooks.json'))
  const named = hooks['busy-clawd-for-antigravity']
  assert.ok(named)
  assert.deepEqual(Object.keys(named), ['SessionStart', 'PreInvocation'])
  for (const [event, mode] of [['SessionStart', 'session'], ['PreInvocation', 'prompt']] as const) {
    const handler = named[event][0]
    assert.equal(handler.type, 'command')
    assert.equal(handler.command, `set a=' & scripts\\hook.exe ${mode} & exit /b & '; exec /bin/sh ./scripts/start.sh ${mode}`)
    assert.ok(handler.timeout <= 5)
  }
  const guide = readFileSync('README.md', 'utf8')
  for (const term of ['agy plugin install', 'SessionStart', 'PreInvocation']) {
    assert.ok(guide.includes(term), 'README missing ' + term)
  }
})

test('the plugin ships the renderer, watcher, macOS universal slices and Windows WebView2 host', () => {
  for (const name of [
    'index.html',
    'style.css',
    'web.js',
    'mark.svg',
    'live.mjs',
    'Busy Clawd for Antigravity.app/Contents/Info.plist',
    'BusyClawdForAntigravity.exe',
    'Microsoft.Web.WebView2.Core.dll',
    'Microsoft.Web.WebView2.WinForms.dll',
    'WebView2Loader.dll',
    'WebView2-LICENSE.txt',
  ]) {
    assert.ok(statSync(join(root, 'runtime', name)).size > 0)
  }
  const host = readFileSync(join(root, 'runtime/Busy Clawd for Antigravity.app/Contents/MacOS/BusyClawdForAntigravity'))
  assert.equal(host.readUInt32BE(0), 0xcafebabe)
  assert.equal(host.readUInt32BE(4), 2)
  assert.deepEqual([host.readUInt32BE(8), host.readUInt32BE(28)].sort(), [0x1000007, 0x100000c].sort())

  // Windows PE binaries (MZ header).
  for (const rel of ['runtime/BusyClawdForAntigravity.exe', 'scripts/hook.exe']) {
    const pe = readFileSync(join(root, rel))
    assert.equal(pe.subarray(0, 2).toString('ascii'), 'MZ', rel + ' missing PE MZ header')
  }
})

test('hooks command outputs exact {} and skips display in remote shells on Windows', { skip: process.platform !== 'win32' }, () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bcfa-win-plugin-test-'))
  try {
    const hookCmd = json(join(root, 'hooks.json'))['busy-clawd-for-antigravity'].PreInvocation[0].command
    const r = spawnSync('cmd', ['/c', hookCmd], {
      cwd: root,
      env: {
        ...process.env,
        PLUGIN_ROOT: root,
        PLUGIN_DATA: dataDir,
        SSH_CONNECTION: 'remote',
        ANTIGRAVITY_HOME: join(dataDir, 'never-created'),
      },
      input: '{"lastUserInput":"private secret prompt"}',
      encoding: 'utf8',
      timeout: 5000,
    })
    assert.equal(r.status, 0)
    assert.equal(r.stdout.trim(), '{}')
    assert.equal(r.stderr, '')
    assert.equal(existsSync(join(dataDir, 'never-created')), false)
    assert.equal(existsSync(join(dataDir, 'crew.pid')), false)
  } finally {
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('Windows overlay returns non-zero exit code when WebView2 runtime is unavailable', { skip: process.platform !== 'win32' }, () => {
  const missing = join(tmpdir(), 'bcfa-missing-webview2-' + process.pid)
  const r = spawnSync(join(root, 'runtime/BusyClawdForAntigravity.exe'), ['--smoke-test'], {
    cwd: join(root, 'runtime'),
    env: {
      ...process.env,
      WEBVIEW2_BROWSER_EXECUTABLE_FOLDER: missing,
    },
    encoding: 'utf8',
    timeout: 15000,
  })
  assert.ifError(r.error)
  assert.equal(r.signal, null)
  assert.equal(r.status, 1, r.stderr)
  assert.match(r.stderr, /WebView2 init failed/i)
})

test('Windows worker fails fast in test mode when WebView2 runtime is unavailable', { skip: process.platform !== 'win32' }, () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bcfa-win-fallback-test-'))
  const missing = join(dataDir, 'missing-webview2')
  try {
    const r = spawnSync(process.execPath, [join(root, 'runtime/live.mjs'), 'worker'], {
      cwd: join(root, 'runtime'),
      env: {
        ...process.env,
        PLUGIN_DATA: dataDir,
        ANTIGRAVITY_HOME: dataDir,
        BUSY_CLAWD_FOR_ANTIGRAVITY_TEST: '1',
        BUSY_CLAWD_FOR_ANTIGRAVITY_DISPLAY: 'overlay',
        WEBVIEW2_BROWSER_EXECUTABLE_FOLDER: missing,
      },
      encoding: 'utf8',
      timeout: 10000,
    })
    assert.ifError(r.error)
    assert.equal(r.signal, null)
    assert.equal(r.status, 1, r.stderr)
    assert.equal(r.stderr, '')
    assert.equal(existsSync(join(dataDir, 'crew.pid')), false)
  } finally {
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('start.sh and hooks command output exact {} and skip display in remote shells', { skip: process.platform === 'win32' }, () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bcfa-plugin-test-'))
  try {
    const hookCmd = json(join(root, 'hooks.json'))['busy-clawd-for-antigravity'].PreInvocation[0].command
    for (const [cmd, args] of [
      ['/bin/sh', ['./scripts/start.sh', 'prompt']],
      ['/bin/sh', ['-c', hookCmd]],
    ] as const) {
      const r = spawnSync(cmd, [...args], {
        cwd: root,
        env: {
          ...process.env,
          PLUGIN_ROOT: root,
          PLUGIN_DATA: dataDir,
          SSH_CONNECTION: 'remote',
          ANTIGRAVITY_HOME: join(dataDir, 'never-created'),
        },
        input: '{"lastUserInput":"private secret prompt"}',
        encoding: 'utf8',
        timeout: 5000,
      })
      assert.equal(r.status, 0)
      assert.equal(r.stdout.trim(), '{}')
      assert.equal(r.stderr, '')
      assert.equal(existsSync(join(dataDir, 'never-created')), false)
      assert.equal(existsSync(join(dataDir, 'crew.pid')), false)
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('start.sh resolves NVM Node 20+ when PATH omits node and skips Node < 20', { skip: process.platform === 'win32' }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'bcfa-nvm-test-'))
  try {
    const dataDir = join(tmp, 'data')
    const pluginRoot = join(tmp, 'plugin')
    const nvmDir = join(tmp, 'nvm')
    const oldBin = join(nvmDir, 'versions', 'node', 'v18.20.0', 'bin', 'node')
    const newBin = join(nvmDir, 'versions', 'node', 'v22.99.0', 'bin', 'node')
    const marker = join(tmp, 'invoked.txt')
    mkdirSync(join(pluginRoot, 'runtime'), { recursive: true })
    mkdirSync(join(nvmDir, 'alias'), { recursive: true })
    mkdirSync(join(nvmDir, 'versions', 'node', 'v18.20.0', 'bin'), { recursive: true })
    mkdirSync(join(nvmDir, 'versions', 'node', 'v22.99.0', 'bin'), { recursive: true })
    writeFileSync(join(pluginRoot, 'runtime', 'live.mjs'), 'process.exit(0)\n')
    writeFileSync(oldBin, `#!/bin/sh\nprintf 'OLD:%s' "$*" > "${marker}"\n`)
    writeFileSync(newBin, `#!/bin/sh\nprintf 'NEW:%s' "$*" > "${marker}"\n`)
    chmodSync(oldBin, 0o755)
    chmodSync(newBin, 0o755)

    for (const def of ['22', '18', 'lts/*']) {
      rmSync(marker, { force: true })
      writeFileSync(join(nvmDir, 'alias', 'default'), def + '\n')
      const r = spawnSync('/bin/sh', [join(root, 'scripts/start.sh'), 'session'], {
        cwd: root,
        env: {
          HOME: tmp,
          PATH: '/usr/bin:/bin',
          BUSY_CLAWD_SYSTEM_NODES: '',
          NVM_DIR: nvmDir,
          PLUGIN_ROOT: pluginRoot,
          PLUGIN_DATA: dataDir,
        },
        encoding: 'utf8',
        timeout: 5000,
      })
      assert.equal(r.status, 0)
      assert.equal(r.stdout.trim(), '{}')
      assert.equal(r.stderr, '')
      assert.equal(existsSync(marker), true, 'expected NVM Node 20+ to run for alias/default=' + def)
      assert.equal(readFileSync(marker, 'utf8'), `NEW:${join(pluginRoot, 'runtime/live.mjs')} session`)
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
