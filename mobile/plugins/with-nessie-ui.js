const { execFileSync } = require('node:child_process')
const { resolve } = require('node:path')
const { withPodfile } = require('expo/config-plugins')

// Declare the workspace pod in the app target before either native module resolver runs.
function addNessieUI(contents) {
  const pod = "  pod 'NessieUI', :path => File.join(__dir__, '../../packages/mobile-ui')"
  const anchor = '  use_expo_modules!'
  if (contents.includes(pod)) return contents
  if (!contents.includes(anchor)) throw new Error('Expo Podfile target changed')
  return contents.replace(anchor, () => pod + '\n' + anchor)
}

module.exports = config => withPodfile(config, mod => {
  execFileSync(process.execPath, [
    resolve(__dirname, '../scripts/release-notes.mjs'), 'ios',
    resolve(__dirname, '../modules/nessie-chat/ios/release-notes.generated.json'),
  ])
  mod.modResults.contents = addNessieUI(mod.modResults.contents)
  return mod
})
module.exports.addNessieUI = addNessieUI
