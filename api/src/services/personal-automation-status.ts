import type { PrismaClient } from '@prisma/client'
import { readPersonalAutomationGrant } from '@nessie/team-admin'
import { PersonalAutomationAuthorizationStatusSchema } from '@nessie/schemas'
import { PersonalAutomationAuthorizationError, readPrivatePersonalAutomation, readPersonalAutomationSource,
  type PersonalAutomationScope } from './personal-automation-source.js'

/** A fresh read for the existing trigger screen; the writer independently reloads all authority. */
export const personalAutomationAuthorizationStatus = async (prisma: PrismaClient, input: PersonalAutomationScope) => {
  let trigger: Awaited<ReturnType<typeof readPrivatePersonalAutomation>>
  try { trigger = await readPrivatePersonalAutomation(prisma, input) } catch (error) {
    if (!(error instanceof PersonalAutomationAuthorizationError)) throw error
    return PersonalAutomationAuthorizationStatusSchema.parse({ eligible: false, usesChatgpt: false,
      canAuthorize: false, canRevoke: false, revision: 0, status: 'not_private' })
  }
  const base = { eligible: true, usesChatgpt: true, canAuthorize: false,
    canRevoke: trigger.personalInferenceAuthorization !== null,
    revision: trigger.personalInferenceAuthorizationRevision }
  try {
    const source = await readPersonalAutomationSource(prisma, input, trigger)
    if (!source) return PersonalAutomationAuthorizationStatusSchema.parse({ ...base,
      usesChatgpt: false, status: 'not_connected' })
    const { binding, model, principal } = source
    const grant = await readPersonalAutomationGrant(prisma, { automationId: trigger.id, principal,
      // No run: the approval is asked of the target it names.
      agentId: trigger.agentId, rootThreadId: trigger.targetThreadId ?? '', rootOccurrenceThreadId: null,
      rootChannelId: trigger.targetThread?.channelId ?? trigger.targetChannelId!,
      binding: { inferenceSource: source.source, bindingId: binding.id, bindingRevision: binding.revision,
        hostId: binding.hostId, modelName: model.name, modelDigest: model.manifestDigest },
      backgroundConsentRevision: model.personalBackgroundConsentRevision ?? null,
      authorizationRevision: trigger.personalInferenceAuthorizationRevision })
    return PersonalAutomationAuthorizationStatusSchema.parse({ ...base,
      canAuthorize: true, status: grant ? 'authorized' : 'needs_authorization' })
  } catch (error) {
    if (!(error instanceof PersonalAutomationAuthorizationError)) throw error
    return PersonalAutomationAuthorizationStatusSchema.parse({ ...base, status: error.reason })
  }
}
