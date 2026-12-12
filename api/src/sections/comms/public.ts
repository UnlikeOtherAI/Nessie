/**
 * Public cross-section facade for the `comms` section.
 *
 * Every other API section that needs comms domain helpers must import them
 * exclusively through this module. When `comms` is extracted into its own
 * server, these functions become the typed inter-service client boundary.
 */
export { deepCrmConnectionFor } from './routes/comms/customer-read.js'
export {
  mailboxActingMember,
  sendMailboxConnectionRefusal,
} from './routes/mailbox-connections.js'
export { visibleCommsTeamIds } from './services/comms/access.js'
export { reconcileCommsContacts } from './services/comms/contacts/backfill.js'
export { createContactServiceDeps, type ContactServiceDeps } from './services/comms/contacts/deps.js'
export type { DeepCrmConnection } from './services/comms/customer-provider-resolution.js'
