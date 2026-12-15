import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { deepCrmToolArguments, resolveLiveEntitlementDecision, type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import { isAdminRole, UoaSessionIdentitySchema } from '@nessie/schemas'
import type { DeepCrmCustomerCall } from '@nessie/team-admin'

import {
  callDeepCrmTool,
  deepCrmCallTransport,
  DEEP_CRM_CALL_TIMEOUT_MS,
  type DeepCrmConnection,
  type DeepCrmToolCaller,
} from '../run/deepcrm-transport.js'

/**
 * Whom the website chat's CRM capture acts as
 * (docs/plans/2026-10-16-website-chat/api.md → "Whom the CRM capture acts
 * as"): exactly one person, the widget's `crmIdentityUserId` — never a system
 * identity, never anonymously, and never somebody else when that person
 * cannot be signed as. Their standing is read again on every run, and every
 * DeepCRM call is signed by the signer the tool-sync sweep uses, so UOA
 * decides at each mint whether they may still act in the team.
 */

export type CrmCaptureRefusalReason =
  /** Not an active member with standing in the widget's team any more, or no linked UOA identity. */
  | 'identity_lost'
  /** UOA refused to mint a delegation for the person. */
  | 'identity_refused'
  /** The team's CRM cannot be used as configured: no DeepCRM here, an incomplete mapping, no HubSpot token. */
  | 'crm_not_ready'
  /** The team's DeepCRM mapping names no email attribute, so a person cannot be found or kept by email. */
  | 'email_unmapped'
  /** The CRM said no: a policy, an approval it wants, a validation, a record this person cannot see. */
  | 'crm_refused'
  /** The job names a conversation that is not the visitor's, or the visitor has no contact. */
  | 'conversation_mismatch'

/** A refusal is final for this job: it is recorded and never retried. */
export class CrmCaptureRefusal extends Error {
  override readonly name = 'CrmCaptureRefusal'

  constructor(readonly reason: CrmCaptureRefusalReason, readonly code: string | null = null) {
    super(code ? `${reason} (${code})` : reason)
  }
}

/** UOA could not say whether the person still stands in the team: retried, never read as a no. */
export class CrmCaptureStandingUnavailable extends Error {
  override readonly name = 'CrmCaptureStandingUnavailable'
}

/** The person, and the subject and credential epoch UOA is asked about. */
export type CrmCapturePerson = { userId: string; subject: string | null; tokenVersion: number | null;
  assuranceCredentialId?: string; assertCurrent?: () => Promise<void>; consume?: (tx: PrismaClient) => Promise<void> }

/**
 * The CRM identity's standing in the widget's team, read live: UOA's
 * `/org/me` through the original captured identity (the admission every unattended grant
 * recheck uses), the team among their live teams; in an organisation with no
 * UOA binding, an active member who is in the team or is an organisation
 * owner or admin.
 */
export const requireCrmCapturePerson = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string; uoaIdentity?: unknown },
  resolveEntitlements: typeof resolveLiveEntitlementDecision = resolveLiveEntitlementDecision,
  humanAuthorityAdmission?: HumanAuthorityAdmission,
): Promise<CrmCapturePerson> => {
  const proof = UoaSessionIdentitySchema.safeParse(input.uoaIdentity)
  const scope = { ...input, uoaIdentity: proof.success ? proof.data : undefined }
  let receipt: HumanAuthorityReceipt | undefined
  const read = async () => {
    if (!humanAuthorityAdmission) return resolveEntitlements(prisma, {
      organizationId: input.organizationId, userId: input.userId, uoaIdentity: scope.uoaIdentity })
    const prepared = await humanAuthorityAdmission.prepare(scope)
    receipt = prepared.receipt
    return prepared.decision
  }
  const decision = await read()
  if (decision.status === 'unavailable') {
    throw new CrmCaptureStandingUnavailable('UnlikeOtherAI could not confirm the CRM identity\'s standing.')
  }
  if (decision.status === 'denied') throw new CrmCaptureRefusal('identity_lost')
  const live = decision.entitlements
  if (live.kind === 'uoa' && !live.teamIds.includes(input.teamId)) throw new CrmCaptureRefusal('identity_lost')
  if (live.kind === 'local') {
    const [member, organization] = await Promise.all([
      prisma.teamMember.findFirst({ where: { teamId: input.teamId, userId: input.userId }, select: { id: true } }),
      prisma.organizationMember.findFirst({
        where: { organizationId: input.organizationId, userId: input.userId, deactivatedAt: null },
        select: { role: true },
      }),
    ])
    if (!organization || (!member && !isAdminRole(organization.role))) throw new CrmCaptureRefusal('identity_lost')
  }
  if (live.kind === 'uoa' && (!proof.success || !proof.data.assuranceCredentialId)) {
    throw new CrmCaptureRefusal('identity_lost')
  }
  return {
    userId: input.userId,
    subject: proof.success ? proof.data.subject : null,
    tokenVersion: proof.success ? proof.data.tokenVersion : null,
    ...(proof.success ? { assuranceCredentialId: proof.data.assuranceCredentialId } : {}),
    consume: async (tx) => {
      if (!humanAuthorityAdmission) return
      if (!receipt) throw new CrmCaptureRefusal('identity_lost')
      const current = await humanAuthorityAdmission.consume(tx, scope, receipt)
      if (current.status === 'unavailable') throw new CrmCaptureStandingUnavailable('Current identity authority is unavailable.')
      if (current.status !== 'allowed') throw new CrmCaptureRefusal('identity_lost')
    },
    assertCurrent: async () => {
      const current = await read()
      if (current.status === 'unavailable') throw new CrmCaptureStandingUnavailable('Current identity authority is unavailable.')
      if (current.status !== 'allowed') throw new CrmCaptureRefusal('identity_lost')
    },
  }
}

/**
 * DeepCRM signed as the person, unattended: the sweep's signer
 * (`humanToolCallHeaders` — Nessie's app key, a UOA delegation exchanged from a
 * subject assertion for the person's subject and epoch in this UOA team, and a
 * context bound to the tool and its arguments) over the worker's one DeepCRM
 * transport. An answer that wants a decision is a refusal: nobody is there to
 * give one.
 */
export const crmCaptureDeepCrmCall = (input: {
  connection: DeepCrmConnection
  person: CrmCapturePerson
  team: { externalOrgId: string; externalTeamId: string }
  /** Each call carries `<prefix>:<uuid>` as its request id. */
  requestPrefix: string
  callTool?: DeepCrmToolCaller
}): DeepCrmCustomerCall => {
  const signer = input.connection.identity
  if (!signer) throw new CrmCaptureRefusal('crm_not_ready', 'DEEPCRM_NOT_CONFIGURED')
  const { subject, tokenVersion } = input.person
  if (!subject || tokenVersion === null) throw new CrmCaptureRefusal('identity_lost')
  const callTool = input.callTool ?? callDeepCrmTool
  const { mcpUrl } = input.connection
  return async (tool, rawArgs) => {
    await input.person.assertCurrent?.()
    const args = deepCrmToolArguments(rawArgs)
    const headers = await signer.humanToolCallHeaders({
      identity: { subject, tokenVersion, assuranceCredentialId: input.person.assuranceCredentialId },
      team: input.team, audience: mcpUrl, tool, args,
      requestId: `${input.requestPrefix}:${randomUUID()}`,
    })
    const result = await callTool({
      transport: deepCrmCallTransport({ identity: signer, mcpUrl, headers }),
      toolName: tool, args, timeoutMs: DEEP_CRM_CALL_TIMEOUT_MS,
    })
    if (result.resultType === 'input_required') throw new CrmCaptureRefusal('crm_refused', 'INPUT_REQUIRED')
    return result
  }
}
