// Verify the Antigravity plugin layout, hooks, runtime assets, and macOS app slice.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve('plugins/busy-clawd-for-antigravity')
const readJson = file => JSON.parse(readFileSync(file, 'utf8'))

const plugin = readJson(resolve(root, 'plugin.json'))
const pkg = readJson(resolve('package.json'))
assert.equal(plugin.name, 'busy-clawd-for-antigravity')
assert.equal(plugin.version, pkg.version)
assert.ok(existsSync(resolve(root, plugin.logo)), 'plugin logo missing')
assert.ok(existsSync(resolve(root, 'skills/busy-clawd-for-antigravity/SKILL.md')), 'plugin skill missing')

const hooks = readJson(resolve(root, 'hooks.json'))
const entry = hooks['busy-clawd-for-antigravity']
assert.ok(entry, 'named hook entry missing in hooks.json')
assert.equal(entry.SessionStart?.[0]?.command, "set a=' & scripts\\hook.exe session & exit /b & '; exec /bin/sh ./scripts/start.sh session")
assert.equal(entry.PreInvocation?.[0]?.command, "set a=' & scripts\\hook.exe prompt & exit /b & '; exec /bin/sh ./scripts/start.sh prompt")
assert.ok(statSync(resolve(root, 'scripts/start.sh')).size > 0, 'start.sh missing')
assert.ok(statSync(resolve(root, 'scripts/hook.exe')).size > 0, 'hook.exe missing')

for (const name of [
  'index.html',
  'style.css',
  'mark.svg',
  'web.js',
  'live.mjs',
  'Busy Clawd for Antigravity.app/Contents/Info.plist',
  'Busy Clawd for Antigravity.app/Contents/MacOS/BusyClawdForAntigravity',
  'BusyClawdForAntigravity.exe',
  'Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll',
  'WebView2Loader.dll',
  'WebView2-LICENSE.txt',
]) {
  assert.ok(statSync(resolve(root, 'runtime', name)).size > 0, `runtime/${name} missing or empty`)
}

console.log('Plugin check passed:', root)
