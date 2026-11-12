import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { start } from './deployment-test-fixture.mjs'

test('pinned SSH and rsync accept only the verified synthetic endpoint before sending credential bytes', {
  skip: process.platform !== 'linux', timeout: 30_000,
}, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'nessie-pinned-ssh-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  for (const key of ['host', 'wrong-host', 'client']) {
    const generated = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(directory, key)])
    assert.equal(generated.status, 0, generated.stderr?.toString())
  }
  const listener = createServer()
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve))
  const port = listener.address().port
  await new Promise(resolve => listener.close(resolve))
  const config = join(directory, 'sshd_config')
  writeFileSync(config, [
    `Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${join(directory, 'host')}`,
    `PidFile ${join(directory, 'sshd.pid')}`, `AuthorizedKeysFile ${join(directory, 'client.pub')}`,
    'StrictModes no', 'PermitRootLogin yes', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no',
    'UsePAM no', 'LogLevel ERROR', '',
  ].join('\n'))
  const sshd = start('/usr/sbin/sshd', ['-D', '-e', '-f', config], { stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(async () => { sshd.child.kill(); await sshd.done })
  const deadline = Date.now() + 5000
  for (;;) {
    if (sshd.child.exitCode !== null) assert.fail((await sshd.done).stderr)
    const connected = await new Promise(resolve => {
      const socket = createConnection({ host: '127.0.0.1', port })
      socket.once('connect', () => { socket.destroy(); resolve(true) })
      socket.once('error', () => resolve(false))
    })
    if (connected) break
    if (Date.now() > deadline) assert.fail('Synthetic SSH endpoint did not start')
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  const bin = join(directory, 'bin')
  mkdirSync(bin)
  // Redirect only the fixture transport into its isolated high-port endpoint.
  writeFileSync(join(bin, 'ssh'), '#!/usr/bin/env bash\nexec /usr/bin/ssh -p "$FIXTURE_PORT" -o HostKeyAlias=127.0.0.1 "$@"\n', { mode: 0o700 })
  const env = { ...process.env, PATH: bin + ':' + process.env.PATH, FIXTURE_PORT: String(port),
    RUNNER_TEMP: directory, DEPLOY_HOST: '127.0.0.1', DEPLOY_USER: 'root',
    DEPLOY_SSH_KEY: readFileSync(join(directory, 'client'), 'utf8') }
  const received = join(directory, 'credential-received')
  const script = 'bash "$1" && printf %s synthetic-credential-bytes | ssh -F "$RUNNER_TEMP/deploy-ssh/config" root@127.0.0.1 "cat > $2"'
  const pin = key => '127.0.0.1 ' + readFileSync(join(directory, key + '.pub'), 'utf8')
  for (const hostKeys of ['', pin('wrong-host'), 'different-host ' + readFileSync(join(directory, 'host.pub'), 'utf8')]) {
    const result = spawnSync('bash', ['-c', script, '_', resolve('scripts/setup-deploy-ssh.sh'), received], {
      env: { ...env, DEPLOY_SSH_KNOWN_HOSTS: hostKeys }, encoding: 'utf8', timeout: 8000,
    })
    assert.notEqual(result.status, 0)
    assert.equal(existsSync(received), false, 'untrusted endpoint must not receive any application bytes')
  }
  const accepted = spawnSync('bash', ['-c', script, '_', resolve('scripts/setup-deploy-ssh.sh'), received], {
    env: { ...env, DEPLOY_SSH_KNOWN_HOSTS: pin('host') }, encoding: 'utf8', timeout: 8000,
  })
  assert.equal(accepted.status, 0, accepted.stderr)
  assert.equal(readFileSync(received, 'utf8'), 'synthetic-credential-bytes')
  const source = join(directory, 'source')
  writeFileSync(source, 'synthetic-rsync-payload')
  const transferred = spawnSync('rsync', ['-a', '-e', `ssh -F ${directory}/deploy-ssh/config`, source,
    `root@127.0.0.1:${directory}/synced`], { env, encoding: 'utf8', timeout: 8000 })
  assert.equal(transferred.status, 0, transferred.stderr)
  assert.equal(readFileSync(join(directory, 'synced'), 'utf8'), 'synthetic-rsync-payload')
})
