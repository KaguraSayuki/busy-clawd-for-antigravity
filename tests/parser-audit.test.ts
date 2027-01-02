import { isCodexWorkCommand as detect, codexExitIsDirect as direct } from '../src/codex-guest.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const work = [
  "codex exec \"audit\"",
  "\"C:\\Program Files\\Codex\\codex.exe\" exec -",
  "cat p|& \"C:\\Program Files\\Codex\\codex.cmd\" exec - >out 2>&1",
  "Get-Content p |&'codex.exe' exec -",
  "&codex exec \"x\"",
  "& '.\\codex.ps1' exec audit",
  "call codex.bat review --base main",
  "echo prep && codex --full-auto exec x",
  "false || codex review",
  "echo ready & codex exec x",
  "codex --version; codex plugin list\ncodex review",
  "env FOO=x BAR='a b' codex -m o3 exec \"task\"",
  "env -i -u X FOO=x codex exec \"task\"",
  "env -- CODEX_HOME=/tmp/c codex e task",
  "A=1 B=\"two words\" codex -c 'a=\"x;y\"' exec x",
  "$env:TEST = \"a\"; & codex.exe review",
  ">log codex exec x",
  "< prompt.txt codex exec -",
  "codex exec<in>out",
  "codex --search -m o3 resume --last",
  "codex --model=o3 --config='k=v' exec x",
  "codex --disable feat exec x",
  "codex -- --help",
  "codex exec -- --help",
  "codex 'Fix the build'",
  "& `\r\n 'codex' exec x",
  "codex `\n exec x",
  "echo 'nope; codex --version' | codex exec -",
  "codex --search \"ask me; codex plugin list\"",
  "codex -m \"o3\" --color auto exec \"ok\" 2>>err",
  "codex -mreview exec \"ok\"",
]
const other = [
  "codex --version",
  "codex.exe -V",
  "codex plugin list",
  "codex --help",
  "git clone https://github.com/x/busy-clawd-for-codex",
  "echo codex exec x",
  "Write-Output 'note; codex exec fake'",
  "Write-Output \"note| codex exec fake\"",
  "printf 'line one\\n&& codex exec fake'",
  "printf 'payload\ncodex exec fake\nend'",
  "echo \"a \\\"quote\\\"; codex exec fake\"",
  "Write-Output \"a `\"quote`\"; codex exec fake\"",
  "Write-Output a`; codex exec fake",
  "echo a\\; codex exec fake",
  "echo 'don''t; codex exec fake'",
  "# note; codex exec fake",
  "echo ok # comment | codex exec fake",
  "<#\ncodex exec fake\n#>",
  "Write-Output @'\ncodex exec fake\n'@",
  "cat <<'EOF'\ncodex exec fake\nEOF",
  "codex exec \"unclosed",
  "codex exec --help",
  "codex review -h",
  "codex resume --help",
  "codex --enable feat plugin list",
  "codex --disable feat --version",
  "codex --search -m foo plugin list",
  "codex --config a=b --help",
  "codex --model",
  "codex >out --version",
  "codex 2>&1 plugin list",
  "codex >log",
  "codex doctor",
  "codex archive example",
  "codex update",
  "codex.exe delete example",
  "codex --remote ws://localhost:8000 archive example",
  "codex --unknown-option foo",
  "https://example.org/codex exec fake",
  "/tmp/codex/ exec x",
  "echo 'codex exec'; npm test",
  "env -i X=1 codex --help",
  "echo FOO=bar codex exec foo",
  "env -u codex exec echo",
  "call \"C:\\Program Files\\Codex\\codex.exe\" plugin list",
  "codex --model=o3 -V",
  "codex --enable=foo plugin list",
  "echo \"x\" >codex exec foo",
  "env A='x; codex exec fake' echo ok",
  "codex -m o3 --no-alt-screen",
]
for (const [expected, lines] of [[true, work], [false, other]] as const)
  for (const line of lines)
    test('command ' + JSON.stringify(line), () => assert.equal(detect(line), expected))

for (const s of [
  "codex exec x",
  "echo setup; cat input | & 'codex.exe' exec - >out 2>&1",
  "echo 'codex exec fake'; codex review --base main",
  "codex exec \"x|y;z\"",
  "env X=1 codex e x",
]) test('direct ' + s, () => assert.equal(direct(s), true))
for (const s of [
  "codex exec x | tee log",
  "codex exec x; echo ok",
  "codex exec x &",
  "true || codex exec x",
  "false && codex exec x",
  "codex exec x; codex exec y",
  "echo 'text; codex exec fake'",
  "codex exec --help",
]) test('ambiguous or absent ' + s, () => assert.equal(direct(s), false))

for (const s of [
  "codex exec help", "codex exec help review", "codex e help resume",
  "codex exec --json help review", "codex exec -hV", "codex exec -Vh",
  "codex exec-server", "codex migrate-rollouts", "codex migrate-nfs-db",
  "cat <<'EOF'\n\tEOF\ncodex exec fake\nEOF", "Write-Output hello; # codex exec fake",
]) test('no launch or handoff ' + JSON.stringify(s), () => {
  assert.deepEqual([detect(s), direct(s)], [false, false])
})
for (const s of [
  "codex exec -- help", "codex review help", "codex exec review help",
  "codex exec --thread-source help review", "codex exec --model help review",
  "codex --worktree exec prompt", "codex --cloud --env abc exec prompt",
  "cat <<-'EOF'\n\tEOF\ncodex exec actual", "Write-Output hello; #\ncodex exec actual",
]) test('literal work and direct handoff ' + JSON.stringify(s), () => {
  assert.deepEqual([detect(s), direct(s)], [true, true])
})
