import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)

type AndroidManifestShape = {
  manifest: {
    application: Array<{ $: Record<string, string> }>
  }
}

const {
  applyAndroidNetworkSecurityManifest,
  renderNetworkSecurityConfig,
  resolveExtraCleartextHosts,
} = require('../../plugins/with-android-network-security') as {
  applyAndroidNetworkSecurityManifest: (manifest: AndroidManifestShape) => AndroidManifestShape
  renderNetworkSecurityConfig: (options?: {
    allowCleartextByDefault?: boolean
    extraCleartextHosts?: string[]
  }) => string
  resolveExtraCleartextHosts: (env?: Record<string, string | undefined>) => string[]
}

test('release Android network security config blocks cleartext globally and pins Nessie/UOA domains', () => {
  const xml = renderNetworkSecurityConfig({ allowCleartextByDefault: false })
  assert.match(xml, /<base-config cleartextTrafficPermitted="false" \/>/)
  assert.match(xml, /<domain-config cleartextTrafficPermitted="false">/)
  assert.match(xml, /<domain includeSubdomains="true">nessie\.works<\/domain>/)
  assert.match(xml, /<domain includeSubdomains="true">unlikeotherai\.com<\/domain>/)
  assert.doesNotMatch(xml, /cleartextTrafficPermitted="true"/)
})

test('debug Android network security config allows local dev cleartext while still pinning Nessie/UOA domains', () => {
  const xml = renderNetworkSecurityConfig({ allowCleartextByDefault: true })
  assert.match(xml, /<base-config cleartextTrafficPermitted="true" \/>/)
  assert.match(xml, /<domain-config cleartextTrafficPermitted="false">/)
  assert.match(xml, /<domain includeSubdomains="true">nessie\.works<\/domain>/)
  assert.match(xml, /<domain includeSubdomains="true">unlikeotherai\.com<\/domain>/)
})

test('EXPO_PUBLIC_ADMIN_URL http override only allows explicit non-product dev hosts', () => {
  assert.deepEqual(
    resolveExtraCleartextHosts({ EXPO_PUBLIC_ADMIN_URL: 'http://192.168.1.50:5455' }),
    ['192.168.1.50'],
  )
  assert.deepEqual(
    resolveExtraCleartextHosts({ EXPO_PUBLIC_ADMIN_URL: 'https://app.nessie.works' }),
    [],
  )
  assert.deepEqual(
    resolveExtraCleartextHosts({ EXPO_PUBLIC_ADMIN_URL: 'http://app.nessie.works' }),
    [],
  )
  assert.deepEqual(
    resolveExtraCleartextHosts({ EXPO_PUBLIC_ADMIN_URL: 'http://id.unlikeotherai.com' }),
    [],
  )

  const xml = renderNetworkSecurityConfig({
    allowCleartextByDefault: false,
    extraCleartextHosts: ['192.168.1.50', 'api.nessie.works'],
  })
  assert.match(xml, /<domain includeSubdomains="false">192\.168\.1\.50<\/domain>/)
  assert.doesNotMatch(xml, /api\.nessie\.works/)
})

test('manifest transform binds networkSecurityConfig and removes usesCleartextTraffic', () => {
  const manifest: AndroidManifestShape = {
    manifest: {
      application: [{
        $: {
          'android:name': '.MainApplication',
          'android:usesCleartextTraffic': 'true',
        },
      }],
    },
  }

  applyAndroidNetworkSecurityManifest(manifest)
  const attrs = manifest.manifest.application[0]!.$
  assert.equal(attrs['android:networkSecurityConfig'], '@xml/network_security_config')
  assert.equal(attrs['android:usesCleartextTraffic'], undefined)
})
