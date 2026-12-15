import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
const require = createRequire(import.meta.url)
const { pinGradleWrapper } = require('../../plugins/with-android-gradle-version') as {
  pinGradleWrapper: (contents: string) => string
}

test('Expo wrapper upgrades retain the compatible Gradle version and its matching digest', () => {
  const template = 'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.0.0-bin.zip\n'
    + 'distributionSha256Sum=previous-release-digest\nnetworkTimeout=10000\n'
  const output = pinGradleWrapper(template)
  assert.match(output, /distributionUrl=https\\:\/\/services.gradle.org\/distributions\/gradle-8\.14\.3-bin\.zip/)
  assert.match(output, /distributionSha256Sum=bd71102213493060956ec229d946beee57158dbd89d0e62b91bca0fa2c5f3531/)
  assert.match(output, /networkTimeout=10000/)
  assert.equal(pinGradleWrapper(output), output)
  assert.equal((pinGradleWrapper('distributionUrl=old\n').match(/distributionSha256Sum=/g) ?? []).length, 1)
  assert.throws(() => pinGradleWrapper('networkTimeout=10000\n'), /no distribution URL/)
})
