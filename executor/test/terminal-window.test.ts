import assert from 'node:assert/strict'
import test from 'node:test'
import { terminalWindowLaunch } from '../src/coding-session/terminal-window.js'
import { terminalLaunch } from '../src/coding-session/terminal-launch.js'

test('generic CLI sessions default to a visible native window and accept explicit hidden starts', async () => {
  const args = { agent: 'terminal', command: [process.execPath] }
  const rules = { mode: 'all' as const, allowlist: [], denylist: [] }
  assert.equal((await terminalLaunch(args, rules)).visible, true)
  assert.equal((await terminalLaunch({ ...args, visible: false }, rules)).visible, false)
  await assert.rejects(terminalLaunch({ ...args, visible: 'false' }, rules), /visible must be a boolean/)
})

test('native terminal launch preserves literal arguments on Windows and macOS', () => {
  const argv = ['C:/Program Files/node.exe', "a'; $(Write-Output injected); '", 'line\nbreak', 'tick`and$dollar']
  const input = { argv, token: 'nessie-terminal-test', packaged: false, env: {} }
  const windows = terminalWindowLaunch({ ...input, platform: 'win32' })
  assert.match(windows.file, /nessie-executor-native.exe$/)
  assert.deepEqual(windows.args, ['terminal-window', '--', ...argv])
  const mac = terminalWindowLaunch({ ...input, packaged: true, platform: 'darwin' })
  const commandLine = mac.args[1]!.split('\n').find((line) => line.startsWith('set terminalTab'))!
  const literal = JSON.parse(commandLine.slice(commandLine.indexOf('do script ') + 10)) as string
  assert.ok(literal.startsWith("exec 'env' 'NESSIE_EXECUTOR_PACKAGED_CLI=1'"))
  assert.ok(literal.includes("'a'\\''; $(Write-Output injected); '\\'''"))
})

test('Linux native visibility needs a desktop and uses an argv launch', () => {
  const input = { platform: 'linux' as const, argv: ['node', 'a;echo no'], token: 'test', packaged: false }
  assert.throws(() => terminalWindowLaunch({ ...input, env: {} }), /terminal_window_no_desktop/)
  assert.deepEqual(terminalWindowLaunch({ ...input, env: { DISPLAY: ':0' } }),
    { file: 'x-terminal-emulator', args: ['-e', 'node', 'a;echo no'] })
})
