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
    const { buildDocumentScript } = await import(pathToFileURL(path.join(root, 'native-admin-cache/build.mjs')).href)
    const script = await buildDocumentScript(path.join(root, 'native-admin-cache/bootstrap.mjs'), 'NessieAdminDocument')
    const nginx = await fs.readFile(path.join(root, '../infrastructure/docker/admin-nginx.conf'), 'utf8')
    const base = /set \$csp_base "([^"\n]+)";/.exec(nginx)?.[1]
    if (!base) throw new Error('Admin content policy not found')
    const policy = base.replace("script-src 'self'", "script-src 'self' blob: 'nonce-__NESSIE_NONCE__'")
      .replace("style-src 'self'", "style-src 'self' blob:")
      .replace("font-src 'self'", "font-src 'self' blob:") + "; worker-src 'self' blob:"
    const directory = path.join(root, 'modules/nessie-admin-cache/ios/generated')
    await fs.mkdir(directory, {recursive:true})
    await fs.writeFile(path.join(directory, 'bootstrap.json'), JSON.stringify({script, policy}))
    return result
  }])
}
