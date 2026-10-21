import { createTelephoneSmsAdmission, loadTelephoneRoutingSettings, SmsInboundWebhook } from '@nessie/team-admin'
import type { Prisma } from '@prisma/client'

/** Reissue the service assertion for the original signed receipt; UOA rechecks factor and team membership. */
export const personalSmsAdmissionCurrent = async (input: {
  organizationId: string; teamId: string; ownerSubject: string | null
  subject: string; tokenVersion: number; fields: Prisma.JsonValue
}): Promise<boolean> => {
  const event = SmsInboundWebhook.parse(input.fields)
  const admission = await createTelephoneSmsAdmission(loadTelephoneRoutingSettings())({
    organizationId: input.organizationId, teamId: input.teamId, ownerSubject: input.ownerSubject,
    accountSid: event.AccountSid, messageSid: event.MessageSid, number: event.From,
  })
  return admission.status === 'admitted' && admission.subject === input.subject
    && admission.tokenVersion === input.tokenVersion
}
