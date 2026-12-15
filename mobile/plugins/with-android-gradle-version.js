const { withDangerousMod } = require('expo/config-plugins')
const { readFile, writeFile } = require('node:fs/promises')
const path = require('node:path')

// React Native 0.83.10 still uses Foojay 0.5, which references IBM_SEMERU,
// removed by Gradle 9. AGP 8.12 runs on this supported Gradle 8 release.
const GRADLE_URL = 'https\\://services.gradle.org/distributions/gradle-8.14.3-bin.zip'
const GRADLE_SHA256 = 'bd71102213493060956ec229d946beee57158dbd89d0e62b91bca0fa2c5f3531'

const pinGradleWrapper = (contents) => {
  if (!/^distributionUrl=.+$/m.test(contents)) throw new Error('Android Gradle wrapper has no distribution URL')
  const next = contents.replace(/^distributionUrl=.+$/m, `distributionUrl=${GRADLE_URL}`)
  return /^distributionSha256Sum=.+$/m.test(next)
    ? next.replace(/^distributionSha256Sum=.+$/m, `distributionSha256Sum=${GRADLE_SHA256}`)
    : `${next.trimEnd()}\ndistributionSha256Sum=${GRADLE_SHA256}\n`
}

module.exports = (config) => withDangerousMod(config, ['android', async (mod) => {
  const wrapper = path.join(mod.modRequest.platformProjectRoot, 'gradle/wrapper/gradle-wrapper.properties')
  await writeFile(wrapper, pinGradleWrapper(await readFile(wrapper, 'utf8')))
  return mod
}])
module.exports.pinGradleWrapper = pinGradleWrapper
