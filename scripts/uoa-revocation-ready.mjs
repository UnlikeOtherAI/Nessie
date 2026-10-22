import {
  acknowledgeUoaRevocationReadiness,
  loadUoaDelegatedIdentitySettings,
  parseUoaRevocationKeys,
} from '../packages/runtime/dist/index.js'

try {
  const settings = loadUoaDelegatedIdentitySettings()
  const keyId = process.env.UOA_REVOCATION_READY_KEY_ID
  const challenge = process.env.UOA_REVOCATION_READY_CHALLENGE
  if (!settings || !keyId || !challenge) throw new Error('Missing readiness configuration')
  await acknowledgeUoaRevocationReadiness(settings, { keyId, challenge },
    parseUoaRevocationKeys(process.env.UOA_REVOCATION_KEYS))
  console.log('UOA accepted Nessie’s revocation readiness.')
} catch {
  console.error('UOA revocation readiness failed. Check the installed key, challenge and UOA connection settings.')
  process.exitCode = 1
}
