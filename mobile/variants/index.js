// One project, two apps. NESSIE_APP_VARIANT selects the identity applied on
// top of the shared Expo config at prebuild and bundle time. Unset (or
// `nessie`) returns the shared config untouched, so the Nessie app is built
// exactly as before. A variant changes identity only; capabilities stay shared.
const fs = require('node:fs')
const path = require('node:path')

const VARIANTS = {
  family: require('./family'),
}

const NESSIE = 'nessie'

const resolveAppVariant = (name = process.env.NESSIE_APP_VARIANT) => {
  if (!name || name === NESSIE) return null
  const variant = VARIANTS[name]
  if (!variant) throw new Error(`Unknown NESSIE_APP_VARIANT "${name}"; use ${[NESSIE, ...Object.keys(VARIANTS)].join(' or ')}`)
  return variant
}

const pluginName = plugin => (Array.isArray(plugin) ? plugin[0] : plugin)

// Replace the options of the plugins whose inputs are identity artwork.
const variantPlugins = (plugins, variant) => plugins.map(plugin => {
  switch (pluginName(plugin)) {
    case 'expo-splash-screen':
      return ['expo-splash-screen', {
        image: variant.splashImage,
        imageWidth: variant.splashImageWidth,
        resizeMode: 'contain',
        backgroundColor: variant.chrome.paper,
      }]
    case './plugins/with-light-app-icon':
      // The appearance setting's alternate icon stays valid with one artwork.
      return ['./plugins/with-light-app-icon', { image: variant.icon }]
    default:
      return plugin
  }
})

const readLocale = (projectRoot, file) => JSON.parse(fs.readFileSync(path.resolve(projectRoot, file), 'utf8'))

const applyAppVariant = (config, variant, projectRoot = path.resolve(__dirname, '..')) => {
  if (!variant) return config
  const baseCopy = readLocale(projectRoot, variant.locales['en-GB']).ios
  const { eas: _nessieEasProject, ...extra } = config.extra ?? {}
  return {
    ...config,
    name: variant.name,
    slug: variant.slug,
    scheme: variant.scheme,
    icon: variant.icon,
    ios: {
      ...config.ios,
      bundleIdentifier: variant.bundleIdentifier,
      buildNumber: variant.iosBuildNumber,
      googleServicesFile: variant.iosGoogleServicesFile,
      infoPlist: { ...config.ios.infoPlist, ...baseCopy },
    },
    android: {
      ...config.android,
      package: variant.androidPackage,
      googleServicesFile: variant.androidGoogleServicesFile,
      adaptiveIcon: { foregroundImage: variant.adaptiveIcon, backgroundColor: variant.chrome.paper },
    },
    plugins: variantPlugins(config.plugins, variant),
    locales: variant.locales,
    // The Nessie EAS project id belongs to the Nessie app; each variant carries
    // its own EAS project.
    extra: {
      ...extra,
      eas: { projectId: variant.easProjectId },
      nessieVariant: {
        id: variant.id,
        adminUrl: variant.adminUrl,
        scheme: variant.scheme,
        devAdminPath: variant.devAdminPath,
        chrome: variant.chrome,
      },
    },
  }
}

module.exports = { applyAppVariant, resolveAppVariant, VARIANTS }
