import type { PrismaClient } from '@prisma/client'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { RETAINED_IMPORT_TOOL_OPERATIONS, projectRetainedImportToolResult,
  type AuthorizedActionContext } from '@nessie/schemas'
import { createRetainedIssuerEnrollment, discoverRetainedImportIssuers,
  readRetainedIssuerEnrollment, revokeRetainedIssuerEnrollment } from './t3-session/ownership/import-issuers.js'
import { createRetainedImportChallenge, listRetainedImportGrants,
  readRetainedImportGrant, revokeRetainedImportGrant } from './t3-session/ownership/import-grants.js'

/** Transport adapters use real canonical services; no injectable approval or service callback. */
export async function executeRetainedImportTool(input: {
  prisma: PrismaClient
  humanAuthority: HumanAuthorityAdmission | undefined
  actor: AuthorizedActionContext
  name: string
  args: unknown
}) {
  const operation = RETAINED_IMPORT_TOOL_OPERATIONS.find(entry => entry.name === input.name)
  if (!operation) return { ok: false, error: 'RETAINED_TOOL_OPERATION_UNKNOWN' } as const
  const parsed = operation.inputSchema.safeParse(input.args)
  if (!parsed.success) return { ok: false, error: 'RETAINED_TOOL_INPUT_REJECTED' } as const
  const identity = 'requestId' in parsed.data ? { requestId: parsed.data.requestId }
    : 'enrollmentId' in parsed.data ? { enrollmentId: parsed.data.enrollmentId }
      : 'grantId' in parsed.data ? { grantId: parsed.data.grantId } : {}
  const evidence = { operation: operation.service, kind: operation.kind, retry: operation.retry, ...identity }
  if (!input.humanAuthority || input.actor.actor.actorType !== 'user' || !input.actor.tenant.teamId
    || !input.actor.actionContext.uoaIdentity) {
    return { ...evidence, ok: false, error: 'RETAINED_TOOL_ADMISSION_REQUIRED', outcome: 'not_dispatched' } as const
  }
  let dispatched = false
  try {
    const prepared = await prepareActorHumanAuthority(input.humanAuthority, input.actor, { fresh: true })
    if (!prepared.actorContext || prepared.decision.status !== 'allowed') {
      return { ...evidence, ok: false, error: 'RETAINED_TOOL_ADMISSION_REQUIRED', outcome: 'not_dispatched' } as const
    }
    const actor = prepared.actorContext
    const db = input.prisma
    let raw: unknown
    // Each named service rechecks the exact current recipient/source. Parsing by
    // its own descriptor preserves correlations without accepting caller authority.
    dispatched = true
    switch (operation.method) {
      case 'discover': raw = await discoverRetainedImportIssuers(db, actor,
        operation.inputSchema.parse(parsed.data).executorId); break
      case 'requestIssuer': raw = await createRetainedIssuerEnrollment(db, actor,
        operation.inputSchema.parse(parsed.data)); break
      case 'readIssuer': raw = await readRetainedIssuerEnrollment(db, actor,
        operation.inputSchema.parse(parsed.data).enrollmentId); break
      case 'revokeIssuer': raw = await revokeRetainedIssuerEnrollment(db, actor,
        operation.inputSchema.parse(parsed.data).enrollmentId); break
      case 'requestImport': raw = await createRetainedImportChallenge(db, actor,
        operation.inputSchema.parse(parsed.data)); break
      case 'listGrants': raw = await listRetainedImportGrants(db, actor,
        operation.inputSchema.parse(parsed.data).executorId); break
      case 'readGrant': raw = await readRetainedImportGrant(db, actor,
        operation.inputSchema.parse(parsed.data).grantId); break
      case 'revokeGrant': raw = await revokeRetainedImportGrant(db, actor,
        operation.inputSchema.parse(parsed.data).grantId); break
    }
    const data = projectRetainedImportToolResult(operation.method, raw)
    const reply = { ...evidence, ok: true, data } as const
    const text = JSON.stringify(reply)
    const wire = { content: [{ type: 'text', text }], isError: false }
    if (Buffer.byteLength(JSON.stringify(wire), 'utf8') > 131_072) {
      throw new Error('RETAINED_TOOL_RESULT_UNAVAILABLE')
    }
    return reply
  } catch {
    // Service errors can follow a committed write. Never echo supplied data,
    // credentials or UOA diagnostics; never auto-retry with a replacement ID.
    return { ...evidence, ok: false, error: 'RETAINED_TOOL_UNAVAILABLE',
      outcome: dispatched && operation.effect !== 'read' ? 'unknown' : 'unavailable' } as const
  }
}
