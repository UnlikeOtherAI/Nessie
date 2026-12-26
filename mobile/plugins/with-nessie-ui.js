const { execFileSync } = require('node:child_process')
const { resolve } = require('node:path')
const { withPodfile } = require('expo/config-plugins')

// Declare the workspace pods in the app target before either native module resolver runs.
function addNessieUI(contents) {
  const anchor = '  use_expo_modules!'
  const pods = [
    "  pod 'NessieUI', :path => File.join(__dir__, '../../packages/mobile-ui')",
    "  pod 'NessieFamilyUI', :path => File.join(__dir__, '../../packages/family-ui')",
  ].filter(pod => !contents.includes(pod))
  if (pods.length === 0) return contents
  if (!contents.includes(anchor)) throw new Error('Expo Podfile target changed')
  return contents.replace(anchor, () => [...pods, anchor].join('\n'))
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
