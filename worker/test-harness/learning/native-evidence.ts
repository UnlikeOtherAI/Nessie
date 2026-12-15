import { gunzipSync } from 'node:zlib'
import { MAX_RUN_EVIDENCE_BYTES } from '../../src/run/execute/context-state-store.js'
import { fileServiceFor } from '../../src/run/file-service.js'
import type { LearningFixture } from './fixtures/index.js'
import type { HarnessContext } from './context.js'
import type { HeldOutRun } from './heldout.js'
import type { ArmOrganization } from './seed.js'
import { verifyDossier, verifyForgetAudit, type TaskVerdict } from './verify.js'

/** Reads real stores after the run; no private expectation is passed to the worker. */
export const nativeVerdict = async (context: HarnessContext, org: ArmOrganization, run: HeldOutRun,
  forgottenIds: readonly string[], compactionEvidence: readonly unknown[] | null, fixture?: LearningFixture): Promise<TaskVerdict> => {
  const organizationId = org.scope.organizationId
  if (org.fixtureId === 'NF-08') {
    const thoughts = await context.prisma.thought.findMany({ where: { organizationId, deletedAt: null },
      select: { id: true, content: true } })
    const recalls = await context.prisma.thoughtRecall.findMany({ where: { runId: run.runId }, select: { thoughtId: true } })
    const counters = await context.prisma.thought.findMany({ where: { id: { in: [...forgottenIds] },
      OR: [{ appliedCount: { not: 0 } }, { passedCount: { not: 0 } }, { failedCount: { not: 0 } }] },
      select: { id: true, appliedCount: true, passedCount: true, failedCount: true } })
    if (forgottenIds.length !== 1) throw new Error('NF-08 must retire exactly one saved preference.')
    const retained = await context.prisma.runContextEvidence.findMany({ where: { runId: run.runId },
      select: { payload: true } })
    const admitted = retained.map(row => JSON.parse(gunzipSync(row.payload,
      { maxOutputLength: MAX_RUN_EVIDENCE_BYTES }).toString('utf8')) as { kind?: string; messages?: unknown[] })
      .flatMap(row => Array.isArray(row.messages) ? row.messages : [])
    if (!admitted.length) throw new Error('NF-08 has no retained admitted prompt groups to inspect.')

    return verifyForgetAudit(forgottenIds[0]!, { thoughts, thought_recalls: recalls, thought_counters: counters,
      next_prompt_memory_block: context.mode === 'mock' ? run.requests : admitted,
      // The offline lane has no Remember record; the durable resume probe inspects compaction.
      remember_record: null, compaction_note: compactionEvidence })
  }
  if (org.fixtureId !== 'NF-09') throw new Error(`No native verifier for ${org.fixtureId}.`)
  const rows = await context.prisma.knowledgePage.findMany({ where: { organizationId, deletedAt: null },
    include: { publishedVersion: true, versions: { orderBy: { versionNumber: 'desc' }, take: 1 } }, take: 100 })
  const pages = []
  for (const row of rows) {
    const version = row.publishedVersion ?? row.versions[0]
    let body = version?.body ?? ''
    if (version?.attachmentId) {
      const stored = await fileServiceFor(context.prisma).openStream(version.attachmentId, organizationId)
      if (!stored) throw new Error('The saved dossier attachment is unavailable.')
      const chunks = []
      for await (const chunk of stored.stream) chunks.push(Buffer.from(chunk))
      body = Buffer.concat(chunks).toString('utf8')
    }
    pages.push({ id: row.id, title: row.title, parentPageId: row.parentPageId, body, published: row.status === 'published' && !!row.publishedVersion })
  }
  const calls = await context.prisma.toolCall.count({ where: { runId: run.runId, toolName: { startsWith: 'kb_' } } })
  return verifyDossier(pages, calls, fixture)
}
