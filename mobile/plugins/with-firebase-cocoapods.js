const { withPodfile } = require('expo/config-plugins')

// RNFirebase 26 resolves Firebase through SPM by default. SPM cannot share
// Firebase's automatic libraries across static pod frameworks, so keep Expo's
// static linkage and resolve Firebase through CocoaPods instead.
module.exports = (config) => withPodfile(config, (mod) => {
  const prefix = '$RNFirebaseDisableSPM = true\n$RNFirebaseAsStaticFramework = true\n'
  if (!mod.modResults.contents.includes('$RNFirebaseDisableSPM = true')) {
    mod.modResults.contents = `${prefix}${mod.modResults.contents}`
  }

  // Xcode 27 rejects dependency targets below iOS 15. Expo's deploymentTarget
  // updates the app, but some Firebase and React Native pods still declare 9-13.
  // The app supports iOS 16.4+, so bring only older pod targets up to that floor.
  if (!mod.modResults.contents.includes('nessie_minimum_pod_deployment_target')) {
    const hookEnd = '    )\n  end\nend\n'
    if (!mod.modResults.contents.includes(hookEnd)) {
      throw new Error('Expo Podfile post_install hook changed; update the Firebase CocoaPods plugin')
    }
    mod.modResults.contents = mod.modResults.contents.replace(hookEnd, `    )

    nessie_minimum_pod_deployment_target = Gem::Version.new('16.4')
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |build_configuration|
        declared = build_configuration.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
        next unless declared&.match?(/\\A\\d+(\\.\\d+)*\\z/)
        if Gem::Version.new(declared) < nessie_minimum_pod_deployment_target
          build_configuration.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '16.4'
        end
      end
    end
  end
end
`)
  }
  return mod
})
