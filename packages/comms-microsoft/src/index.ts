export { createMicrosoftConnector } from './connector.js'
export type { MicrosoftConnectorDeps } from './config.js'
export {
  MicrosoftApiError,
  MicrosoftDeltaCursorExpiredError,
  MicrosoftReauthorizationRequiredError,
} from './errors.js'
export {
  MicrosoftIdentityError,
  readMicrosoftAccountIdentity,
  readMicrosoftTokenIdentity,
  type MicrosoftAccountIdentity,
  type MicrosoftTokenIdentity,
} from './identity.js'
export {
  MICROSOFT_MAIL_VISIBILITY,
  normalizeMicrosoftDeletion,
  normalizeMicrosoftMessage,
} from './normalize.js'
export { decodeMicrosoftDeltaCursor } from './sync.js'
export type { FetchLike, FetchResponse } from './http.js'

export { decodeMicrosoftMailNotifications, microsoftClientStateMatches } from './subscriptions.js'
export {
  createMicrosoftEvent,
  deleteMicrosoftEvent,
  listMicrosoftBusyBlocks,
  listMicrosoftCalendars,
  listMicrosoftEvents,
  microsoftEventReachesOthers,
  MicrosoftCalendarShapeError,
  respondToMicrosoftEvent,
  updateMicrosoftEvent,
  type MicrosoftCalendarEvent,
  type MicrosoftCalendarSummary,
  type MicrosoftEventInput,
} from './calendar.js'

export * from './graph/teams.js'
export * from './graph/files.js'
export * from './graph/excel.js'

export { MicrosoftGraphClient } from './client.js'
export {
  listMicrosoftFolders, microsoftFolderIdFor, listMicrosoftThreads, readMicrosoftConversation,
  readMicrosoftAttachment, MicrosoftMailAttachmentLimitError,
  type MicrosoftMailAttachment, type MicrosoftMailCalendarInvite, type MicrosoftMailConversation,
  type MicrosoftMailFolderSummary, type MicrosoftMailMessage, type MicrosoftMailThreadSummary,
  type MicrosoftMailThreadsQuery,
} from './mail.js'
export { organiseMicrosoftThreads, type MicrosoftMailOrganiseInput } from './mail-organise.js'
export {
  canonicalMicrosoftDraftFingerprint, createMicrosoftDraft, updateMicrosoftDraft, deleteMicrosoftDraft,
  sendMicrosoftDraft,
  sendMicrosoftMail, type MicrosoftMailComposeInput, type MicrosoftMailDraftRef, type MicrosoftMailOutboundAttachment,
  type MicrosoftMailSentRef,
} from './mail-compose.js'
