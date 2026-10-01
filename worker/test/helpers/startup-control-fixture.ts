import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes, randomUUID, scrypt as nodeScrypt } from 'node:crypto'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

import { Pool } from 'pg'
import { disconnectControlPools, TeamScopeError } from '@nessie/db'
import { createLocalBootstrapControl, createWorkerDispatchRuntime, createWorkerTeamAuthorityRuntime,
} from '@nessie/runtime'

const execute = promisify(execFile)
const scrypt = promisify(nodeScrypt)
const localBootstrapEnvironment = ['NESSIE_MODE', 'NESSIE_CONFIG_PATH', 'NESSIE_AUTH_PROVIDERS', 'UOA_DOMAIN',
  'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CLIENT_SECRET'] as const

/** Genuine process boots on one protected isolated fixture, with no product-content or identity seed. */
export const startupControlFixture = async () => {
  const prefix = process.env.NESSIE_TEST_DATABASE_ROLE_PREFIX
  const connection = process.env.MIGRATION_DATABASE_URL
  if (!prefix || !connection) throw new Error('The protected original startup fixture is required.')
  const target = new URL(connection)
  if (!target.pathname.startsWith('/nessie_team_isolation_db_')
    || !decodeURIComponent(target.username).startsWith(prefix)) {
    throw new Error('Startup proof requires its owned isolated database.')
  }
  for (const name of ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
    'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL']) {
    const source = process.env[name]
    if (!source) throw new Error(`Missing protected fixture ${name}.`)
    const catalogue = new URL(source)
    if (catalogue.pathname !== target.pathname || !decodeURIComponent(catalogue.username).startsWith(prefix)) {
      throw new Error('The original startup catalogues must name the same owned fixture.')
    }
  }
  const offline = new Pool({ connectionString: connection, max: 1 })
  const runtimes: Awaited<ReturnType<typeof createWorkerDispatchRuntime>>[] = []
  const bootIds: string[] = []
  const original = createWorkerTeamAuthorityRuntime({ uoaConfigured: false })
  let preserveBootLineage = false
  return {
    createDispatch: async () => {
      const workerInstanceId = randomUUID()
      const runtime = await createWorkerDispatchRuntime({ workerInstanceId, authorizeClaim: original.authorizeClaim })
      runtimes.push(runtime)
      const registered = await offline.query<{ id: string }>(`SELECT id FROM security.worker_boot_receipts
        WHERE worker_identity_digest=encode(public.digest($1::text,'sha256'),'hex')`, [workerInstanceId])
      assert.equal(registered.rows.length, 1)
      bootIds.push(registered.rows[0]!.id)
      return runtime
    },
    /** Explicitly complete the real first-owner AUTH flow before native descriptor production. */
    completeLocalInstallation: async (runtime: Awaited<ReturnType<typeof createWorkerDispatchRuntime>>) => {
      if (!runtimes.includes(runtime)) throw new TeamScopeError('The original fixture BOOT is required.')
      const saved = new Map(localBootstrapEnvironment.map((key) => [key, process.env[key]]))
      for (const key of localBootstrapEnvironment) delete process.env[key]
      process.env.NESSIE_MODE = 'local'
      process.env.NESSIE_CONFIG_PATH = '/nonexistent/nessie-native-descriptor-fixture.json'
      try {
        const bootstrap = createLocalBootstrapControl(runtime)
        if (!await bootstrap.isOperationalReady()) {
          const phase = await bootstrap.readPhase()
          if (phase !== 'unprepared') {
            throw new Error(`A fresh native descriptor fixture cannot complete from phase ${phase}.`)
          }
          const apiDirectory = fileURLToPath(new URL('../../../api/', import.meta.url))
          const prepared = await execute(process.execPath, ['--import', 'tsx', 'src/db/prepare-local-bootstrap-cli.ts'],
            { cwd: apiDirectory })
          assert.equal(prepared.stdout, 'Original empty local installation readiness prepared.\n')
          assert.equal(prepared.stderr, '')
          // From here the original BOOT may be durably referenced by the challenge,
          // even if a later AUTH call or readiness recheck reports an error.
          preserveBootLineage = true
          const state = await bootstrap.resolveState()
          assert.ok(state, 'The genuine original BOOT must issue the first-owner challenge.')
          const salt = randomBytes(16).toString('hex')
          const passwordHash = `scrypt$${salt}$${((await scrypt('fixture-only-password', salt, 64)) as Buffer).toString('hex')}`
          await bootstrap.consume({ token: state.token, email: 'native-descriptor-owner@example.invalid',
            displayName: 'Native descriptor fixture owner', passwordHash, userAgent: '' })
          // AUTH consumption commits durable BOOT, challenge and birth lineage.
          preserveBootLineage = true
          assert.equal(await bootstrap.isOperationalReady(), true,
            'The original AUTH consumption must establish complete retained local-install lineage.')
        }
        // The issuer and tick receipts are retained lineage referenced by AUTH and native descriptors.
        preserveBootLineage = true
      } finally {
        for (const [key, value] of saved) {
          if (value === undefined) delete process.env[key]
          else process.env[key] = value
        }
      }
    },
    close: async () => {
      try {
        await Promise.all(runtimes.map((runtime) => runtime.close()))
        if (!preserveBootLineage) {
          await offline.query('DELETE FROM security.control_tick_claims WHERE worker_boot_id=ANY($1::uuid[])', [bootIds])
          await offline.query('DELETE FROM security.worker_boot_receipts WHERE id=ANY($1::uuid[])', [bootIds])
        }
      } finally {
        await offline.end()
        await disconnectControlPools()
      }
    },
  }
}
