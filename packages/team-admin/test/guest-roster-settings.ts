import { generateKeyPairSync } from 'node:crypto'
import { after } from 'node:test'

/** The product signs its own synthetic caller assertion. Tests supply the roster response. */
export const installGuestRosterSettings = () => {
  const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'pem', type: 'pkcs8',
  })
  const testSettings = {
    UOA_BASE_URL: 'https://uoa.test',
    UOA_CLIENT_SECRET: 'test-client-secret',
    UOA_CONFIG_JWT_KID: 'test-kid',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(String(privateKey)).toString('base64'),
    UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
    UOA_DOMAIN: 'nessie.test',
    UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
    UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
  }
  for (const [key, value] of Object.entries(testSettings)) {
    const previous = process.env[key]
    process.env[key] = value
    after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
  }
}
