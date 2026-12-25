const { adminTarget } = require('./metro-admin-resolve')

/** Lets Metro bundle the Admin controllers from `admin/src` (docs/plans/2026-12-24-native-without-webview). */
module.exports = config => {
  const resolve = config.resolver.resolveRequest
  config.resolver.resolveRequest = (context, moduleName, platform) =>
    (resolve ?? context.resolveRequest)(context, adminTarget(moduleName, context.originModulePath), platform)
  process.env.NESSIE_ADMIN_UPSTREAM_TRANSFORMER = config.transformer.babelTransformerPath
  config.transformer.babelTransformerPath = require.resolve('./metro-admin-transformer')
  return config
}
