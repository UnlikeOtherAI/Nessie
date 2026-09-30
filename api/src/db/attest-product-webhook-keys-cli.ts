/** Offline migrator only. No serving route, vault enumeration or plaintext output. */
import { pathToFileURL } from 'node:url'

import { loadConfig, resolveEncryptionKeyRing } from '@nessie/config'
import { createProductWebhookKeyFingerprint } from '@nessie/db'
import { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, decryptWithKeyRing, encryptWithKeyRing } from '@nessie/runtime'

const servingVariables = ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
  'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL'] as const
const verifiedOwner = `p.product_slug='deepsignal' AND p.isolation_state='active' AND NOT t.system_managed
  AND t.organization_id=p.organization_id AND o.external_org_id IS NOT DISTINCT FROM t.external_org_id
  AND ((o.external_org_id IS NULL AND t.external_team_id IS NULL)
    OR (o.external_org_id IS NOT NULL AND t.external_team_id IS NOT NULL))`

const offlineUrl = (): string => {
  const value = process.env.MIGRATION_DATABASE_URL
  if (!value) throw new Error('An explicit migration connection is required.')
  const migration = new URL(value)
  for (const name of servingVariables) {
    const runtime = new URL(process.env[name] ?? '')
    if (runtime.username === migration.username || runtime.pathname !== migration.pathname
      || runtime.hostname !== migration.hostname || runtime.port !== migration.port) {
      throw new Error('The migration connection must be distinct from all serving connections.')
    }
  }
  return value
}

const main = async (): Promise<void> => {
  if (process.argv.length !== 2) throw new Error('Usage: attest:product-webhook-keys')
  const prisma = new PrismaClient({ datasources: { db: { url: offlineUrl() } }, log: [] })
  try {
    const role = await prisma.$queryRawUnsafe<Array<{ offline: boolean }>>(`SELECT
      pg_has_role(current_user,'nessie_data_owner','MEMBER') AND (
        (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) OR NOT (
        pg_has_role(current_user,'nessie_runtime','MEMBER') OR pg_has_role(current_user,'nessie_auth_control','MEMBER')
        OR pg_has_role(current_user,'nessie_policy_control','MEMBER')
        OR pg_has_role(current_user,'nessie_dispatch_control','MEMBER')
        OR pg_has_role(current_user,'nessie_descriptor_control','MEMBER'))) AS offline`)
    if (role[0]?.offline !== true) throw new Error('The offline migration role is required.')
    const config = loadConfig({ argv: [] })
    const ring = resolveEncryptionKeyRing(config, config.auth.secret)
    let cursor: string | null = null
    let checked = 0
    let reencrypted = 0
    while (true) {
      const page: Array<{ id: string }> = await prisma.$queryRawUnsafe(`SELECT p.id
        FROM public.product_webhook_secrets p JOIN public.teams t ON t.id=p.team_id
        JOIN public.organizations o ON o.id=p.organization_id WHERE ${verifiedOwner}
        AND ($1::uuid IS NULL OR p.id>$1::uuid) ORDER BY p.id LIMIT 100`, cursor)
      if (!page.length) break
      for (const pointer of page) {
        const rotated = await prisma.$transaction(async (tx) => {
          const rows = await tx.$queryRawUnsafe<Array<{
            id: string; organization_id: string; team_id: string; ciphertext: string; iv: string; auth_tag: string
          }>>(`SELECT p.id,p.organization_id,p.team_id,p.ciphertext,p.iv,p.auth_tag
            FROM public.product_webhook_secrets p JOIN public.teams t ON t.id=p.team_id
            JOIN public.organizations o ON o.id=p.organization_id WHERE ${verifiedOwner}
            AND p.id=$1::uuid FOR UPDATE OF p`, pointer.id)
          const row = rows[0]
          if (!row) throw new Error('The original verified credential pointer changed.')
          const opened = decryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.productWebhook,
            { ciphertext: row.ciphertext, iv: row.iv, authTag: row.auth_tag })
          if (opened.needsReencryption) {
            const replacement = encryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.productWebhook, opened.plaintext)
            const count = await tx.$executeRawUnsafe(`UPDATE public.product_webhook_secrets
              SET ciphertext=$1,iv=$2,auth_tag=$3,updated_at=clock_timestamp()
              WHERE id=$4::uuid AND organization_id=$5::uuid AND team_id=$6::uuid
                AND ciphertext=$7 AND iv=$8 AND auth_tag=$9`, replacement.ciphertext, replacement.iv,
            replacement.authTag, row.id, row.organization_id, row.team_id, row.ciphertext, row.iv, row.auth_tag)
            if (count !== 1) throw new Error('The original credential update was refused.')
          }
          const comparison = await createProductWebhookKeyFingerprint(opened.plaintext)
          await tx.$executeRawUnsafe('SELECT security.install_product_webhook_key_comparison($1::uuid,$2,$3)',
            row.id, comparison.comparisonKeyVersion, comparison.fingerprint)
          return opened.needsReencryption
        }, { timeout: 10_000 })
        checked += 1
        if (rotated) reencrypted += 1
      }
      cursor = page.at(-1)!.id
    }
    process.stdout.write(`Attested ${checked} verified Team webhook pointers; re-encrypted ${reencrypted}.\n`)
  } finally { await prisma.$disconnect() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    // Crypto/driver errors can contain SQL parameters. Never print the cause.
    process.stderr.write('Offline webhook-key attestation failed; serving startup must remain stopped.\n')
    process.exitCode = 1
  })
}
