/** Explicit offline migration operator. Application startup never imports this utility. */
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { Client } from 'pg'
import { loadOfflineRegistry, readHistoricalSnapshot } from './snapshot.js'
import { stageHistoricalPreview, applyHistoricalPreview } from './activation.js'
import { sealOriginalAuditCheckpoint } from './audit-v1.js'
import { digest, parseManifest, parsePreview, protectedPath, readProtectedMetadata, record } from './operator-input.js'

const migrationName = '20260930180000_offline_historical_activation'
const run = async (): Promise<void> => {
  const [mode, inputFile, outputOrDigest, ...unknown] = process.argv.slice(2)
  if ((mode !== 'preview' && mode !== 'apply') || !inputFile || !outputOrDigest || unknown.length) {
    throw new Error('Use preview protected-manifest protected-preview, or apply protected-preview reviewed-digest.')
  }
  const original = await readProtectedMetadata(inputFile), registry = await loadOfflineRegistry()
  if (record(original).registryDigest !== registry.digest) throw new Error('The reviewed immutable registry differs.')
  if (!process.env.MIGRATION_DATABASE_URL) throw new Error('A separate offline migration identity is required.')
  const client = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
  await client.connect()
  try {
    const role = await client.query('SELECT pg_has_role(session_user,$1,$2) AS admitted', ['nessie_data_owner', 'MEMBER'])
    if (role.rows[0]?.admitted !== true) throw new Error('Application identities cannot activate history.')
    const migration = await readFile(new URL(`../../../../api/prisma/migrations/${migrationName}/migration.sql`,
      import.meta.url), 'utf8')
    const checksum = createHash('sha256').update(migration).digest('hex')
    const installed = await client.query(`SELECT 1 FROM public._prisma_migrations WHERE migration_name=$1
      AND checksum=$2 AND finished_at IS NOT NULL AND rolled_back_at IS NULL`, [migrationName, checksum])
    if (installed.rowCount !== 1) throw new Error('The exact immutable offline migration is not installed.')
    for (const [variable, role] of [['DATABASE_URL', 'runtime'], ['AUTH_CONTROL_DATABASE_URL', 'auth_control'],
      ['POLICY_CONTROL_DATABASE_URL', 'policy_control'], ['DISPATCH_CONTROL_DATABASE_URL', 'dispatch_control'],
      ['DESCRIPTOR_CONTROL_DATABASE_URL', 'descriptor_control']]) {
      const url = process.env[variable!]
      if (!url) throw new Error('Every genuine restricted catalogue identity is required.')
      const actual = new URL(url), original = new URL(process.env.MIGRATION_DATABASE_URL)
      if (actual.host !== original.host || actual.pathname !== original.pathname) throw new Error('One original database required.')
      const restricted = new Client({ connectionString: url }); await restricted.connect()
      try {
        if ((await restricted.query('SELECT security.check_closed_catalogue($1) AS safe', [`nessie_${role}`]))
          .rows[0]?.safe !== true) throw new Error('The complete current restricted catalogue must pass.')
      } finally { await restricted.end() }
    }
    if (mode === 'preview') {
      const input = parseManifest(original), output = await protectedPath(outputOrDigest)
      const batchId = (await client.query('SELECT security.offline_begin_activation($1,$2) AS id',
        [input.backupDigest, input.drainDigest])).rows[0]?.id as string
      for (const binding of input.bindings) {
        const result = await client.query('SELECT security.offline_bind_team($1,$2,$3,$4,$5,$6,$7) AS ok',
          [batchId, binding.organizationId, binding.teamId, binding.sourceKind,
            binding.externalOrganizationId, binding.externalTeamId, binding.proofDigest])
        if (result.rows[0]?.ok !== true) throw new Error('The independently verified original Team binding differs.')
      }
      for (const org of [...new Set(input.bindings.map((binding) => binding.organizationId))].sort()) {
        await sealOriginalAuditCheckpoint(client, batchId, org)
      }
      const snapshot = await readHistoricalSnapshot(client, batchId, registry)
      const preview = await stageHistoricalPreview(client, batchId, snapshot)
      await writeFile(output, JSON.stringify({ version: 'original-historical-preview-v1', registryDigest: registry.digest,
        ...preview }) + '\n', { flag: 'wx', mode: 0o600 })
      process.stdout.write(`Protected preview saved: ${preview.decisions.filter((d) => d.disposition === 'eligible').length}`
        + ` eligible, ${preview.decisions.filter((d) => d.disposition === 'quarantine').length} quarantined.\n`)
    } else {
      await applyHistoricalPreview(client, parsePreview(original), digest(outputOrDigest))
      process.stdout.write('Exact reviewed original history applied; ambiguous records remain sealed.\n')
    }
  } finally { await client.end() }
}

try { await run() } catch (error) {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'operator_refused'
  // SQL detail/payload, identity contents and credential-bearing URLs never enter diagnostics.
  process.stderr.write(`Original offline activation refused (${code}).\n`)
  process.exitCode = 1
}
