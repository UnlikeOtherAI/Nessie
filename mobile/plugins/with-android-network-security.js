const fs = require('node:fs')
const path = require('node:path')
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins')

const HTTPS_REQUIRED_DOMAINS = ['nessie.works', 'unlikeotherai.com']
const CONFIG_RESOURCE_NAME = 'network_security_config'

const isHttpsRequiredHost = (host) => {
  const lower = host.trim().toLowerCase().replace(/\.$/, '')
  return HTTPS_REQUIRED_DOMAINS.some(
    (domain) => lower === domain || lower.endsWith(`.${domain}`),
  )
}

/**
 * Allows a single explicit non-product `http://` dev override host when
 * `EXPO_PUBLIC_ADMIN_URL` is configured at build time (e.g., standalone Release
 * APK testing against a LAN dev server). Nessie and UOA domains are never
 * permitted over cleartext even if passed here.
 */
const resolveExtraCleartextHosts = (env = process.env) => {
  const override = env.EXPO_PUBLIC_ADMIN_URL?.trim()
  if (!override) return []
  try {
    const parsed = new URL(override)
    if (parsed.protocol !== 'http:') return []
    const host = parsed.hostname.replace(/^\[|\]$/g, '')
    if (!host || isHttpsRequiredHost(host)) return []
    return [host]
  } catch {
    return []
  }
}

const escapeXml = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\'', '&apos;')

const renderNetworkSecurityConfig = ({
  allowCleartextByDefault = false,
  extraCleartextHosts = [],
} = {}) => {
  const pinnedDomains = HTTPS_REQUIRED_DOMAINS
    .map((domain) => `        <domain includeSubdomains="true">${escapeXml(domain)}</domain>`)
    .join('\n')

  const allowedExtras = [...new Set(extraCleartextHosts.filter((host) => host && !isHttpsRequiredHost(host)))]
  const extraBlock = !allowCleartextByDefault && allowedExtras.length > 0
    ? `\n    <domain-config cleartextTrafficPermitted="true">\n${
      allowedExtras.map((host) => `        <domain includeSubdomains="false">${escapeXml(host)}</domain>`).join('\n')
    }\n    </domain-config>`
    : ''

  return `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="${allowCleartextByDefault ? 'true' : 'false'}" />
    <domain-config cleartextTrafficPermitted="false">
${pinnedDomains}
    </domain-config>${extraBlock}
</network-security-config>
`
}

const applyAndroidNetworkSecurityManifest = (manifest) => {
  const application = manifest?.manifest?.application?.[0]
  if (!application) throw new Error('Expected <application> element in AndroidManifest.xml')
  application.$ = application.$ ?? {}
  application.$['android:networkSecurityConfig'] = `@xml/${CONFIG_RESOURCE_NAME}`
  delete application.$['android:usesCleartextTraffic']
  return manifest
}

const writeXml = (platformProjectRoot, sourceSet, contents) => {
  const targetDir = path.join(platformProjectRoot, 'app', 'src', sourceSet, 'res', 'xml')
  fs.mkdirSync(targetDir, { recursive: true })
  fs.writeFileSync(path.join(targetDir, `${CONFIG_RESOURCE_NAME}.xml`), contents, 'utf8')
}

const withAndroidNetworkSecurity = (config) => {
  config = withAndroidManifest(config, (mod) => {
    mod.modResults = applyAndroidNetworkSecurityManifest(mod.modResults)
    return mod
  })

  return withDangerousMod(config, ['android', async (mod) => {
    const { platformProjectRoot } = mod.modRequest
    const extraCleartextHosts = resolveExtraCleartextHosts()
    writeXml(
      platformProjectRoot,
      'main',
      renderNetworkSecurityConfig({ allowCleartextByDefault: false, extraCleartextHosts }),
    )
    writeXml(
      platformProjectRoot,
      'debug',
      renderNetworkSecurityConfig({ allowCleartextByDefault: true }),
    )
    return mod
  }])
}

module.exports = withAndroidNetworkSecurity
module.exports.HTTPS_REQUIRED_DOMAINS = HTTPS_REQUIRED_DOMAINS
module.exports.applyAndroidNetworkSecurityManifest = applyAndroidNetworkSecurityManifest
module.exports.renderNetworkSecurityConfig = renderNetworkSecurityConfig
module.exports.resolveExtraCleartextHosts = resolveExtraCleartextHosts
