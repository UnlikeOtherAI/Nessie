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
    const preview = process.env.NESSIE_DEVICE_ADMIN_DIST
    if (preview && (process.env.EXPO_PUBLIC_RELEASE_CHANNEL !== 'direct' || process.env.NESSIE_APP_VARIANT === 'family'
      || process.env.EXPO_PUBLIC_NATIVE_CHAT_PREVIEW !== '1')) throw new Error('Packaged admin requires a direct preview build')
    const entry = preview ? 'preview-document.mjs' : 'bootstrap.mjs'
    const script = await buildDocumentScript(path.join(root, 'native-admin-cache', entry), 'NessieAdminDocument')
    const policy = await readNativeAdminContentPolicy(path.join(root, '..'))
    const directory = path.join(root, 'modules/nessie-admin-cache/ios/generated')
    await fs.mkdir(directory, {recursive:true})
    const pack = path.join(directory, 'preview.gz')
    let descriptor
    if (preview) {
      const { packDevicePreview } = await import(pathToFileURL(path.join(root, 'native-admin-cache/pack-device-preview.mjs')).href)
      descriptor = await packDevicePreview(preview, pack)
    } else {
      await fs.rm(pack, {force:true})
    }
    await fs.writeFile(path.join(directory, 'bootstrap.json'), JSON.stringify({script, policy, descriptor}))
    return result
  }])
}
