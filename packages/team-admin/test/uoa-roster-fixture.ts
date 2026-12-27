import { generateKeyPairSync } from 'node:crypto'

export const withRosterSettings = async (run: () => Promise<void>) => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
  const settings = { UOA_BASE_URL: 'https://uoa.example.test', UOA_DOMAIN: 'nessie.example.test',
    UOA_CLIENT_SECRET: 'fixture-client-secret', UOA_CONFIG_JWT_KID: 'fixture-key',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
    UOA_CONFIG_URL: 'https://nessie.example.test/uoa/config.jwt',
    UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json',
    UOA_REDIRECT_URL: 'https://nessie.example.test/login' }
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]))
  Object.assign(process.env, settings)
  try { await run() } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}
