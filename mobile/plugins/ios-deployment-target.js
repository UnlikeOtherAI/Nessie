module.exports = function iosDeploymentTarget(config) {
  const target = config.ios?.deploymentTarget ?? config.plugins
    ?.find(plugin => Array.isArray(plugin) && plugin[0] === 'expo-build-properties')?.[1]?.ios?.deploymentTarget
  if (typeof target !== 'string' || !/^\d+(\.\d+)*$/.test(target)) {
    throw new Error('Missing or invalid iOS deployment target')
  }
  return target
}
