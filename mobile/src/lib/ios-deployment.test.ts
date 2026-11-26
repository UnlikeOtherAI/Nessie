import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { URL } from 'node:url'
import { createRequire } from 'node:module'
import test from 'node:test'

const requireConfig = createRequire(import.meta.url)
const iosDeploymentTarget = requireConfig('../../plugins/ios-deployment-target')
const nessie = requireConfig('../../app.json').expo
const dictation = requireConfig('../../../native/dictation-mobile/app.config.js')

test('the shared keyboard can use the minimum OS of each host app', () => {
  assert.equal(iosDeploymentTarget(nessie), '17.0')
  assert.equal(iosDeploymentTarget(dictation), '16.4')
  assert.equal(iosDeploymentTarget({ ...nessie, ios: { deploymentTarget: '18.0' } }), '18.0')
})

test('both hosts raise low CocoaPods resource targets to their own supported minimum', () => {
  for (const host of [nessie, dictation]) {
    assert.ok(host.plugins.some((plugin: unknown) =>
      typeof plugin === 'string' && plugin.endsWith('/with-ios-pod-deployment-target')))
  }
})

test('only the Nessie host autolinks its iOS 17 chat module', () => {
  const chat = requireConfig('../../modules/nessie-chat/package.json')
  const podspec = readFileSync(new URL('../../modules/nessie-chat/ios/NessieChat.podspec', import.meta.url), 'utf8')
  const [, chatTarget] = /:ios => ['"]([\d.]+)['"]/.exec(podspec) ?? []
  assert.equal(chatTarget, iosDeploymentTarget(nessie))
  assert.ok(requireConfig('../../../native/dictation-mobile/package.json').expo.autolinking.exclude.includes(chat.name))
  assert.ok(!requireConfig('../../package.json').expo.autolinking?.exclude?.includes(chat.name))
})
