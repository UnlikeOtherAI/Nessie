const { withGradleProperties, withSettingsGradle } = require('expo/config-plugins')

module.exports = config => {
  config = withSettingsGradle(config, result => {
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
  return withGradleProperties(config, result => {
    const append = (key, paths) => {
      const entry = result.modResults.find(item => item.type === 'property' && item.key === key)
      const previous = (entry?.value || '').split(',').map(value => value.trim()).filter(Boolean)
      const value = [...new Set([...previous, ...paths])].join(',')
      if (entry) entry.value = value
      else result.modResults.push({ type: 'property', key, value })
    }
    // A library's resource exclusions do not propagate to the containing APK.
    append('android.packagingOptions.excludes', ['META-INF/INDEX.LIST'])
    append('android.packagingOptions.merges', ['META-INF/io.netty.versions.properties',
      'META-INF/DEPENDENCIES', 'META-INF/LICENSE.md', 'META-INF/NOTICE.md'])
    return result
  })
}
