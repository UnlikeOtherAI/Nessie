import assert from 'node:assert/strict'
import test from 'node:test'
import { reuseImage } from './reuse-ci-image.mjs'

const options = { name: 'app', sha: 'a'.repeat(40), base: 'b'.repeat(40), runId: '123',
  repository: 'UnlikeOtherAI/Nessie', archive: '/tmp/current-image.tar' }
const artifact = { name: 'production-image-app', expired: false }

test('unchanged image comes from the baseline artifact and only revision metadata changes', () => {
  const commands = []
  assert.equal(reuseImage(options, {
    gh: (args) => { commands.push(['gh', ...args]); return JSON.stringify({ artifacts: [artifact] }) },
    docker: (args, input) => {
      commands.push(['docker', ...args, ...(input ? [input] : [])])
      return JSON.stringify([{ Config: { Labels: { 'org.opencontainers.image.revision': options.base } } }])
    },
  }), true)
  assert.ok(commands[1].includes('123'))
  assert.deepEqual(commands[3], ['docker', 'image', 'inspect', `nessie-ci-app:${options.base}`])
  assert.deepEqual(commands[4], ['docker', 'build', '--pull=false', '--tag', `nessie-ci-app:${options.sha}`, '-',
    `FROM nessie-ci-app:${options.base}\nLABEL org.opencontainers.image.revision=${options.sha}\n`])
  assert.deepEqual(commands[5], ['docker', 'save', '--output', options.archive, `nessie-ci-app:${options.sha}`])
});

test('missing or expired baseline artifacts request a fresh build', () => {
  for (const artifacts of [[], [{ ...artifact, expired: true }]]) {
    assert.equal(reuseImage(options, {
      gh: () => JSON.stringify({ artifacts }), docker: () => assert.fail('must not load an unavailable artifact'),
    }), false)
  }
});

test('mismatched image revision fails closed rather than saving or rebuilding', () => {
  const commands = []
  assert.throws(() => reuseImage(options, {
    gh: () => JSON.stringify({ artifacts: [artifact] }),
    docker: (args) => { commands.push(args[0]); return JSON.stringify([{ Config: { Labels: {} } }]) },
  }), /verified baseline/)
  assert.deepEqual(commands, ['load', 'image'])
});

test('invalid identity cannot reach GitHub or Docker', () => {
  for (const change of [{ name: 'unknown' }, { base: 'main' }, { sha: '' }, { runId: 'x' }]) {
    assert.throws(() => reuseImage({ ...options, ...change }, {
      gh: () => assert.fail(), docker: () => assert.fail(),
    }), /Invalid unchanged image identity/)
  }
});
