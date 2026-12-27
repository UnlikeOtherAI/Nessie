import type { EmailTriggerSetupOptions } from '@nessie/schemas'

export const EMAIL_ACCOUNT = '60000000-0000-4000-8000-000000000081'
export const EMAIL_PERSONAL = '60000000-0000-4000-8000-000000000082'
export const EMAIL_SENDER = '60000000-0000-4000-8000-000000000083'
export const EMAIL_ENDPOINT = '60000000-0000-4000-8000-000000000084'
export const OTHER_READER = '60000000-0000-4000-8000-000000000004'
export const incomingMailDefaults = { defaultAction: 'none' as const, inboxFolderAction: 'inherit' as const,
  inboxEffectiveAction: 'none' as const, inboxReaderHasTrigger: false }

export const emailTriggerOptions = (personal: boolean, conflict: boolean, noAccess: boolean): EmailTriggerSetupOptions => ({
  accounts: [{ account: { kind: 'mailbox', id: personal ? EMAIL_PERSONAL : EMAIL_ACCOUNT },
    label: noAccess ? 'Decisions · hello@example.test'
      : personal ? 'Business · business@example.test' : 'Support · support@example.test',
    personal, readerEligible: !noAccess, automaticReplyEligible: personal, explicitFolderCount: 1,
    ...(!personal && !noAccess ? { clientsEndpointId: EMAIL_ENDPOINT } : {}),
    ...(conflict ? { currentReader: { agentId: OTHER_READER, name: 'Lena' } } : {}),
    incomingMailActions: conflict ? { ...incomingMailDefaults, inboxFolderAction: OTHER_READER,
      inboxEffectiveAction: OTHER_READER, inboxReaderHasTrigger: true } : incomingMailDefaults }],
  correspondents: [{ account: { kind: 'mailbox', id: EMAIL_SENDER }, label: 'Registered colleague · colleague@example.test' }],
})
