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
  // The app supports iOS 17.0+, so bring only older pod targets up to that floor.
  const minimum = config.ios?.deploymentTarget ?? config.plugins
    ?.find(plugin => Array.isArray(plugin) && plugin[0] === 'expo-build-properties')?.[1]?.ios?.deploymentTarget
  if (!/^\d+\.\d+$/.test(minimum ?? '')) throw new Error('Missing iOS deployment target')
  if (mod.modResults.contents.includes('nessie_minimum_pod_deployment_target')) {
    // Expo may prebuild into an existing ios directory after the app floor moves.
    mod.modResults.contents = mod.modResults.contents
      .replace(/nessie_minimum_pod_deployment_target = Gem::Version.new\('[\d.]+'\)/,
        `nessie_minimum_pod_deployment_target = Gem::Version.new('${minimum}')`)
      .replace(/(if Gem::Version.new\(declared\) < nessie_minimum_pod_deployment_target\s+build_configuration.build_settings\['IPHONEOS_DEPLOYMENT_TARGET'\] = )'[\d.]+'/,
        '$1nessie_minimum_pod_deployment_target.to_s')
  } else {
    const hookEnd = '    )\n  end\nend\n'
    if (!mod.modResults.contents.includes(hookEnd)) {
      throw new Error('Expo Podfile post_install hook changed; update the Firebase CocoaPods plugin')
    }
    mod.modResults.contents = mod.modResults.contents.replace(hookEnd, `    )

    nessie_minimum_pod_deployment_target = Gem::Version.new('${minimum}')
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |build_configuration|
        declared = build_configuration.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
        next unless declared&.match?(/\\A\\d+(\\.\\d+)*\\z/)
        if Gem::Version.new(declared) < nessie_minimum_pod_deployment_target
          build_configuration.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = nessie_minimum_pod_deployment_target.to_s
        end
      end
    end
  end
end
`)
  }
  return mod
})
