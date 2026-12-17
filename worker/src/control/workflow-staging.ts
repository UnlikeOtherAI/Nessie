import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import { safeFetch } from '@nessie/runtime'
import { readWriter, currentWriter } from '../run/dev-ticket-writer.js'
import { ticketWorkspaces } from '../run/dev-ticket-workspace.js'

const deployment = z.object({
  versionSha: z.string().regex(/^[0-9a-f]{40,64}$/),
  deploymentId: z.string().trim().min(1).max(160).regex(/^[a-zA-Z0-9._-]+$/).optional(),
})

/** The URL is part of the approved workspace policy. No author-supplied
 * address, header, query, credentials, redirect or PR text enters this read. */
export async function stagingVersion(url: string, get = safeFetch) {
  const response = await get(url, { headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(5000) }, { redirectPolicy: 'none', credentialsPresent: false })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error('STAGING_UNAVAILABLE')
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      if ((size += next.value.byteLength) > 4096) throw new Error('STAGING_RESPONSE_TOO_LARGE')
      chunks.push(next.value)
    }
    return deployment.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  } finally { await reader.cancel() }
}

/** A read failure withdraws the previous attestation. Only the current
 * writer's unit can change, even if two PRs share a staging environment. */
export async function refreshWorkflowStaging(db: PrismaClient, unitId: string, runId: string, version: number) {
  const active = await db.devTicketWriter.findFirst({ where: { workUnitId: unitId, releasedAt: null,
    withdrawnAt: null, prHead: { not: null }, workUnit: { workflowRunId: runId } }, select: { id: true } })
  if (!active) return
  const writer = await readWriter(db, active.id)
  const link = await db.devThreadLink.findUnique({ where: { id: active.id } })
  if (!writer || !writer.prHead || !link || writer.workUnitId !== unitId) return
  const route = await currentWriter(db, writer, link, ticketWorkspaces(db))
  const read = route.stagingVersionUrl ? await stagingVersion(route.stagingVersionUrl).catch(() => null) : null
  const evidence = read ? [{
    repo: route.repository.host.toLowerCase() + '/' + route.repository.repositoryId, workUnit: unitId,
    generation: writer.generation, headSha: writer.prHead, provider: 'workspace',
    checkId: read.deploymentId ?? read.versionSha, environment: 'staging', policyRevision: route.revision,
    attempt: version, versionSha: read.versionSha, passed: read.versionSha === writer.prHead,
  }] : []
  await db.$transaction(async tx => {
    await currentWriter(tx, writer, link, ticketWorkspaces(tx), true)
    await tx.$executeRaw`
      UPDATE workflow_work_units u SET evidence = coalesce((
        SELECT jsonb_agg(entry) FROM jsonb_array_elements(u.evidence) entry
        WHERE entry->>'environment' IS DISTINCT FROM 'staging'
      ), '[]'::jsonb) || ${JSON.stringify(evidence)}::jsonb
      FROM workflow_runs_v2 r WHERE u.workflow_run_id = r.id AND r.id = ${runId}::uuid
        AND r.version = ${version} AND r.status = 'running' AND u.id = ${unitId}::uuid
        AND u.generation = ${writer.generation} AND u.pull_request->>'headSha' = ${writer.prHead}`
  })
}
