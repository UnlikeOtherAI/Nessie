const path = require('node:path')
const { getSentryExpoConfig } = require('@sentry/react-native/metro')

const withDictation = require('./metro-dictation')
const config = getSentryExpoConfig(__dirname)
const defaultResolve = config.resolver.resolveRequest

config.resolver.resolveRequest = (context, moduleName, platform) => {
  // Native builds bundle the platform-neutral source from the workspace
  // without depending on a prior TypeScript emit.
  const target = moduleName === '@nessie/error-reporting'
    ? path.resolve(__dirname, '../packages/error-reporting/src/core.ts')
    : moduleName
  return (defaultResolve ?? context.resolveRequest)(context, target, platform)
}

module.exports = withDictation(config)
