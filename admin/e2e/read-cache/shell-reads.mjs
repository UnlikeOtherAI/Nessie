// The reads the app shell makes on every signed-in page, answered as a team
// with none of these things answers them. Each answer goes through the schema
// the route promises: a read answered in the wrong shape (an empty list where
// an object is promised) stops the whole app drawing, and a suite then fails
// far from the cause.
import {
  ChannelsInboxUnreadResponseSchema, ChannelSupervisionSchema, ConnectedMailAccountRecordSchema,
  ConnectedMailAccountSummaryResponseSchema, LockedChannelDoorSchema, PendingMandatoryActionSchema,
  SiteAgentPilotSchema, TIME_ZONE_SETTING_KEY,
} from '@nessie/schemas'

const nothingUnread = ChannelsInboxUnreadResponseSchema.parse({
  projects: [], direct: [], shared: [],
  projectsUnreadTotal: 0, directUnreadTotal: 0, sharedUnreadTotal: 0, threadsUnreadTotal: 0,
})

const SHELL_READS = {
  '/api/auth/accounts': { accounts: [] },
  '/api/site-agent/pilot': SiteAgentPilotSchema.parse({ enabled: false, canTeach: false }),
  '/api/v1/agents/retired-identities': [],
  '/api/v1/billing-platform/announcements/banner': null,
  '/api/v1/comms/mail/accounts': ConnectedMailAccountRecordSchema.array().parse([]),
  '/api/v1/comms/mail/accounts/summary':
    ConnectedMailAccountSummaryResponseSchema.parse({ totalUnread: 0, accounts: [] }),
  '/api/v1/identity/presence': { users: [] },
  '/api/v1/integrations/mandatory-actions': PendingMandatoryActionSchema.array().parse([]),
  '/api/v1/messaging/channels/inbox/unread': nothingUnread,
  '/api/v1/messaging/channels/locked': LockedChannelDoorSchema.array().parse([]),
  // A saved personal zone keeps the shell from trying to save the device zone.
  '/api/v1/workflows/settings/scoped': { settings: [{
    key: TIME_ZONE_SETTING_KEY, value: { timeZone: 'Europe/London' }, setAtScope: 'user',
    lockedAtScope: null, canEdit: true, lockedHere: false,
  }] },
}

const supervision = ChannelSupervisionSchema.parse({ readableBySupervisors: false })

/** What one of those reads answers, or undefined when `path` is not one of them. */
export const shellRead = (path) => {
  if (Object.hasOwn(SHELL_READS, path)) return SHELL_READS[path]
  if (/^\/api\/v1\/identity\/channels\/[^/]+\/supervision$/u.test(path)) return supervision
  if (/^\/api\/v1\/agents\/threads\/[^/]+\/waiting-card$/u.test(path)) return { card: null }
  return undefined
}
