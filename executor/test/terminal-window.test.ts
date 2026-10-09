import assert from 'node:assert/strict'
import test from 'node:test'
import { terminalWindowLaunch } from '../src/coding-session/terminal-window.js'

test('native terminal launch preserves literal arguments on Windows and macOS', () => {
  const argv = ['C:/Program Files/node.exe', "a'; $(Write-Output injected); '", 'line\nbreak', 'tick`and$dollar']
  const input = { argv, token: 'nessie-terminal-test', packaged: true, env: {} }
  const windows = terminalWindowLaunch({ ...input, platform: 'win32' })
  assert.equal(windows.file, 'powershell.exe')
  const encoded = windows.args.at(-1)!.match(/EncodedCommand ([A-Za-z0-9+/=]+)/)![1]!
  const script = Buffer.from(encoded, 'base64').toString('utf16le')
  assert.equal(script, "$env:NESSIE_EXECUTOR_PACKAGED_CLI='1'; & "
    + argv.map((arg) => "'" + arg.replaceAll("'", "''") + "'").join(' '))
  const mac = terminalWindowLaunch({ ...input, platform: 'darwin' })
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
