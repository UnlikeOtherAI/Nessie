const { withSettingsGradle } = require('expo/config-plugins')

module.exports = config => withSettingsGradle(config, result => {
  const marker = '// Nessie embeds the complete Kelpie SDK as an independent compiler build.'
  if (!result.modResults.contents.includes(marker)) {
    result.modResults.contents += '\n' + marker + '\n'
      + "includeBuild('../../vendor/kelpie/core/android') {\n"
      + '    dependencySubstitution {\n'
      + "        substitute module('com.unlikeotherai.kelpie:browser') using project(':')\n"
      + '    }\n}\n'
  }
  return result
})
