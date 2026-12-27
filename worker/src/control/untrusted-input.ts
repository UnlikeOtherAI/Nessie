import { JEV_MODEL_ID } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { DecisionModelClient, HumanAuthorityAdmission } from '@nessie/runtime'
import {
  UntrustedInputJobSchema, UntrustedInputSettingsSchema, isUntrustedInput, triggerVisibilityRevision,
  type UntrustedInputSettings, type UntrustedInputReceipt,
} from '@nessie/schemas'
import { z } from 'zod'
import type { DeepCrmConnection, DeepCrmToolCaller } from '../run/deepcrm-transport.js'
import { assertTriggerRunAdmission } from './trigger-run-admission.js'
import { screenUntrustedInput } from './untrusted-input-screen.js'
import { crmCaptureDeepCrmCall, requireCrmCapturePerson } from './website-chat-crm-identity.js'

type IntakeDeps = {
  prisma: PrismaClient
  decisionClient?: DecisionModelClient
  humanAuthorityAdmission: HumanAuthorityAdmission
  deepCrm: DeepCrmConnection
  callTool?: DeepCrmToolCaller
}

/** Each field is a server-issued reference or a label from the owner's closed list. */
export const intakeRecord = (deliveryId: string, settings: UntrustedInputSettings, category: string) => {
  const crm = settings.crm
  if (!crm || !settings.categories.includes(category)) throw new Error('Invalid intake destination')
  return {
    object_type: crm.objectType,
    data: { [crm.titleField]: 'Nessie intake ' + deliveryId, [crm.categoryField]: category },
    reason: 'Classified external input. Original retained separately in private webhook history.',
    idempotency_key: 'nessie-intake:' + deliveryId,
  }
}

const receipt = (outcome: UntrustedInputReceipt['outcome'], category?: string, recordId?: string): UntrustedInputReceipt => ({
  kind: 'untrustedInput', model: JEV_MODEL_ID, rubric: 1, outcome,
  ...(category ? { category } : {}), ...(recordId ? { recordId } : {}),
})

export const processUntrustedInput = async (deps: IntakeDeps, payload: unknown): Promise<void> => {
  const { prisma, decisionClient, humanAuthorityAdmission } = deps
  const { deliveryId, operation } = UntrustedInputJobSchema.parse(payload)
  if (operation === 'expire') {
    await prisma.untrustedInputEvidence.deleteMany({ where: { deliveryId, expiresAt: { lte: new Date() } } })
    return
  }

  const pending = { id: deliveryId, status: 'pending' as const, source: 'untrusted' }
  const delivery = await prisma.agentTriggerDelivery.findFirst({
    where: pending,
    select: { evidence: true, launchRevision: true, visibilityRevision: true, historyAudience: true,
      trigger: { select: {
        id: true, type: true, agentId: true, targetChannelId: true, targetThreadId: true, config: true,
        launchRevision: true, enabled: true, status: true, retiredAt: true,
        workflowInstallationId: true, managedSourceKey: true,
        agent: { select: { agentKind: true, organizationId: true, projectId: true, teamId: true } },
      } } },
  })
  if (!delivery) return
  const stop = async (outcome: UntrustedInputReceipt['outcome']) => {
    await prisma.agentTriggerDelivery.updateMany({ where: pending, data: { status: 'skipped', payload: receipt(outcome) } })
  }
  const { trigger, evidence } = delivery
  const { agent, agentId, targetChannelId, targetThreadId, config } = trigger
  if (!evidence || evidence.expiresAt <= new Date() || !agent || !agentId || !targetChannelId || !targetThreadId
    || trigger.type !== 'webhook' || !trigger.enabled || trigger.status !== 'active' || trigger.retiredAt
    || trigger.workflowInstallationId || trigger.managedSourceKey || trigger.launchRevision !== delivery.launchRevision
    || (triggerVisibilityRevision(config) ?? null) !== delivery.visibilityRevision || !isUntrustedInput(config)) {
    return stop('inactive')
  }
  const parsed = UntrustedInputSettingsSchema.safeParse(config.untrustedInput)
  if (!parsed.success) return stop('inactive')
  const settings = parsed.data
  const target = { agent, agentId, targetChannelId, targetThreadId, config, triggerType: trigger.type } as const
  const admission = await assertTriggerRunAdmission(prisma, target, humanAuthorityAdmission).catch(() => null)
  if (!admission) return stop('inactive')
  const { organizationId, teamId, userId, uoaIdentity } = admission.executionOrigin
  if (!teamId || !userId || userId !== delivery.historyAudience) return stop('inactive')
  const screened = await screenUntrustedInput(decisionClient, evidence.body, settings.categories, {
    organizationId, teamId, userId, agentId, uoaIdentity, actorId: agentId, actorType: 'agent',
    requestId: 'untrusted-input:' + deliveryId, systemComponent: 'untrusted-input',
  })
  if (screened.outcome !== 'clear') return stop(screened.outcome)

  const { category } = screened
  const current = { id: trigger.id, launchRevision: delivery.launchRevision, enabled: true, status: 'active' as const,
    retiredAt: null, agentId, targetChannelId, targetThreadId }
  if (!settings.crm) {
    await prisma.agentTriggerDelivery.updateMany({ where: { ...pending, trigger: current },
      data: { status: 'delivered', deliveredAt: new Date(), payload: receipt('clear', category) } })
    return stop('inactive')
  }
  const authority = await prisma.commsCrmAuthority.findUnique({
    where: { organizationId_teamId: { organizationId, teamId } },
    select: { provider: true, externalOrgId: true, externalTeamId: true },
  })
  if (authority?.provider !== 'deepcrm' || !authority.externalOrgId || !authority.externalTeamId) return stop('inactive')
  const person = await requireCrmCapturePerson(prisma, { organizationId, teamId, userId, uoaIdentity },
    undefined, humanAuthorityAdmission).catch(() => null)
  if (!person) return stop('inactive')

  // Reserve the one outbound attempt before contacting DeepCRM. Even a lost response, crash or queue redelivery
  // cannot start another automation. An unconfirmed write remains visible for the owner to reconcile.
  const fresh = await assertTriggerRunAdmission(prisma, target, humanAuthorityAdmission).catch(() => null)
  if (!fresh || fresh.executionOrigin.userId !== userId) return stop('inactive')
  const claim = await prisma.agentTriggerDelivery.updateMany({ where: { ...pending, trigger: current },
    data: { status: 'skipped', payload: receipt('crmUnconfirmed', category) } })
  if (!claim.count) return stop('inactive')
  const crm = settings.crm
  let recordId: string
  try {
    const call = crmCaptureDeepCrmCall({ connection: deps.deepCrm, person, callTool: deps.callTool,
      team: { externalOrgId: authority.externalOrgId, externalTeamId: authority.externalTeamId },
      requestPrefix: 'untrusted-input:' + deliveryId })
    const result = await call('crm_record_create', intakeRecord(deliveryId, settings, category))
    if (result.isError) return
    const response = z.object({ record: z.object({ id: z.string().uuid(), object_type: z.literal(crm.objectType) }) })
      .parse(result.structuredContent)
    recordId = response.record.id
  } catch { return }
  await prisma.agentTriggerDelivery.update({ where: { id: deliveryId },
    data: { status: 'delivered', deliveredAt: new Date(), payload: receipt('crmCreated', category, recordId) } })
}
