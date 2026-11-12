import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const installers = [
  ['set-ledger-app-key.sh', ['LEDGER_PROXY_TOKEN'], true],
  ['set-uoa-billing-credentials.sh', ['UOA_BILLING_APP_KEY_NESSIE', 'UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE'], true],
  ['set-deepsignal-app-key.sh', ['DEEPSIGNAL_MCP_APP_KEY'], true],
  ['set-remember-secret.sh', ['NESSIE_REMEMBER_SECRET']],
  ['set-deepwater-events-secret.sh', ['DEEPWATER_EVENTS_SECRET']],
  ['set-sentry-dsn.mjs', ['NESSIE_SERVER_SENTRY_DSN']],
  ['set-github-board-credentials.mjs', ['NESSIE_BOARD_GITHUB_CLIENT_ID', 'NESSIE_BOARD_GITHUB_CLIENT_SECRET']],
  ['set-companies-house-api-key.sh', ['NESSIE_COMPANIES_HOUSE_API_KEY']],
]
const names = [...installers.flatMap(([, keys]) => keys), 'REGISTRY_USER', 'REGISTRY_TOKEN']

function execute(command, args, input, environment = {}) {
  // Node closes extra descriptors unless explicitly passed to each child.
  const result = spawnSync(command, args, {
    input, env: { ...process.env, ...environment },
    stdio: ['pipe', 'inherit', 'inherit', 'ignore', 'ignore', 'ignore', 'ignore', 'ignore', 'ignore', 9],
  })
  if (result.error || result.status !== 0) throw new Error('Deployment credential installation failed')
}

async function main() {
  if (process.argv[2] === 'encode') {
    process.stdout.write(JSON.stringify(Object.fromEntries(names.map(name => [name, process.env[name] ?? '']))))
    return
  }
  if (process.argv[2] !== 'install' || !process.argv[3]) throw new Error('Expected encode or install RELEASE')
  if (process.env._NESSIE_DEPLOY_LOCK_INHERITED !== '1') throw new Error('Deployment credentials require the transaction lock')
  let raw = ''
  for await (const chunk of process.stdin) {
    raw += chunk
    if (raw.length > 65_536) throw new Error('Deployment credentials exceed the input limit')
  }
  let values
  try { values = JSON.parse(raw) } catch { throw new Error('Invalid deployment credential input') }
  if (!values || Array.isArray(values) || typeof values !== 'object'
    || Object.keys(values).some(name => !names.includes(name))
    || names.some(name => typeof values[name] !== 'string' || /[\r\n\0]/.test(values[name]))) {
    throw new Error('Expected single-line deployment credential values')
  }
  const directory = join(process.argv[3], 'infrastructure/compose')
  // Verify actual lock custody before invoking even an older installer.
  execute('bash', [join(import.meta.dirname, 'deployment-lock.sh'), 'true'], '')
  const billingValidator = join(directory, 'validate-uoa-billing-credentials.mjs')
  if (existsSync(billingValidator)) execute(process.execPath, [billingValidator], '', {
    UOA_BILLING_APP_KEY_NESSIE: values.UOA_BILLING_APP_KEY_NESSIE,
    UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: values.UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE,
  })
  for (const [file, keys, required] of installers) {
    const path = join(directory, file)
    if (!existsSync(path)) {
      if (required) throw new Error(`Missing required installer ${file}`)
      console.log(`This verified tree predates ${file}; no setting to install`)
      continue
    }
    execute(file.endsWith('.sh') ? 'bash' : process.execPath, [path], keys.map(key => values[key]).join('\n') + '\n')
  }
  if (!/^[A-Za-z0-9_-]+$/.test(values.REGISTRY_USER) || !values.REGISTRY_TOKEN) {
    throw new Error('Registry credentials are required')
  }
  execute('docker', ['login', 'ghcr.io', '-u', values.REGISTRY_USER, '--password-stdin'], values.REGISTRY_TOKEN + '\n')
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
