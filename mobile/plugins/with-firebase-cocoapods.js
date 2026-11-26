const { withPodfile } = require('expo/config-plugins')

// RNFirebase 26 resolves Firebase through SPM by default. SPM cannot share
// Firebase's automatic libraries across static pod frameworks, so keep Expo's
// static linkage and resolve Firebase through CocoaPods instead.
module.exports = (config) => withPodfile(config, (mod) => {
  const prefix = '$RNFirebaseDisableSPM = true\n$RNFirebaseAsStaticFramework = true\n'
  if (!mod.modResults.contents.includes('$RNFirebaseDisableSPM = true')) {
    mod.modResults.contents = `${prefix}${mod.modResults.contents}`
  }
  return mod
})
