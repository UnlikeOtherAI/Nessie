const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { withDangerousMod, withInfoPlist } = require('expo/config-plugins')

module.exports = config => {
  config = withInfoPlist(config, result => {
    delete result.modResults.WKAppBoundDomains
    return result
  })
  return withDangerousMod(config, ['ios', async result => {
    const root = result.modRequest.projectRoot
    const { buildDocumentScript, readNativeAdminContentPolicy } = await import(pathToFileURL(path.join(root, 'native-admin-cache/build.mjs')).href)
    const script = await buildDocumentScript(path.join(root, 'native-admin-cache/bootstrap.mjs'), 'NessieAdminDocument')
    const policy = await readNativeAdminContentPolicy(path.join(root, '..'))
    const directory = path.join(root, 'modules/nessie-admin-cache/ios/generated')
    await fs.mkdir(directory, {recursive:true})
    await fs.writeFile(path.join(directory, 'bootstrap.json'), JSON.stringify({script, policy}))
    return result
  }])
}
