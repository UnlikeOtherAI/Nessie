export { createGoogleConnector } from './connector.js'
export type { GoogleConnectorDeps } from './config.js'
export {
  GMAIL_READONLY_SCOPE,
  DEFAULT_OFF_LABELS,
  decodeHistoryCursor,
  decodeIncrementalCursor,
  encodeCursor,
  type HistoryCursor,
  type IncrementalCursor,
} from './config.js'
export {
  GmailApiError,
  GmailHistoryExpiredError,
  GmailReauthorizationRequiredError,
} from './errors.js'
export {
  decodePubSubNotification,
  GmailPubSubDecodeError,
  type GmailPubSubNotification,
} from './pubsub.js'
export {
  normalizeGmailMessage,
  normalizeGmailDeletion,
  GMAIL_VISIBILITY,
} from './normalize.js'
export {
  readGoogleIdentity,
  GoogleIdentityError,
  type GoogleAccountIdentity,
} from './identity.js'
export {
  GoogleResponseTooLargeError,
  isMailServiceUnavailableReason,
  isScopeReason,
} from './http.js'
export {
  createGoogleMeetSpace,
  GOOGLE_MEET_CREATE_SCOPE,
  GoogleMeetApiError,
} from './meet.js'
export type { FetchLike, FetchResponse } from './http.js'

export {
  buildRawMessage,
  canonicalDraftFingerprintInput,
  MimeBuildError,
  type OutboundMessage,
  type OutboundAttachment,
  type OutboundInlineImage,
} from './gmail/mime-build.js'
export {
  createGmailDraft,
  createPreparedGmailDraft,
  prepareGmailDraft,
  updateGmailDraft,
  updatePreparedGmailDraft,
  getGmailDraft,
  deleteGmailDraft,
  sendGmailDraft,
  sendGmailMessage, sendPreparedGmailMessage,
  type GmailDraftRef,
  type GmailDraftContent,
  type PreparedGmailDraft,
} from './gmail/drafts.js'
export {
  searchGmailThreads,
  getGmailMessage,
  getGmailThread,
  type GmailThreadSummary,
  type GmailMessageDetail,
} from './gmail/read.js'
export {
  GMAIL_EXTERNAL_LIST_MAX_BYTES,
  GMAIL_EXTERNAL_METADATA_MAX_BYTES,
  GMAIL_EXTERNAL_THREAD_MAX_BYTES,
  isExternalReadableMessage,
  findGmailSentThreadId,
  listGmailInboxChanges,
  listGmailMailThreads,
  readGmailMailThread,
  readGmailMessageThreadId,
  type GmailExternalRead,
  type GmailMailConversation,
  type GmailMailThreadPage,
} from './gmail/mail-surface.js'
export {
  GmailSearchFilterError,
  gmailFolderLabelId,
  gmailMailSearchQuery,
  type GmailMailSearchFilters,
  type GmailSearchCorpus,
} from './gmail/mail-search-query.js'

export {
  listCalendars,
  listEvents,
  listEventsInRange,
  queryFreeBusy,
  createEvent,
  eventReachesOthers,
  patchEvent,
  deleteEvent,
  type CalendarSummary,
  type CalendarEvent,
  type BusyBlock,
  type CreateEventInput,
} from './calendar/client.js'

export { respondToEvent } from './calendar/client.js'
export {
  listGmailLabels,
  modifyGmailThread,
  trashGmailThread,
  getGmailAttachment,
  type GmailLabelRef,
} from './gmail/read.js'
export {
  searchGoogleContacts,
  type GoogleContact,
} from './contacts/people.js'

export { markGmailMessagesRead } from './gmail/read-state.js'
export { attachmentFingerprint, appendDraftAttachments } from './gmail/draft-attachments.js'
export { readGmailMailAttachment } from './gmail/mail-attachment.js'

export {
  DRIVE_FILE_KINDS,
  GOOGLE_DOC_MIME,
  GOOGLE_FOLDER_MIME,
  GOOGLE_SHEET_MIME,
  GOOGLE_SLIDES_MIME,
  downloadDriveFile,
  driveSearchQuery,
  exportDriveFileText,
  getDriveFile,
  isGoogleNativeFile,
  searchDriveFiles,
  textExportMime,
  type DriveFileDetail,
  type DriveFileKind,
  type DriveFileSummary,
  type DriveSearchInput,
} from './drive/files.js'
export { googleFileIdFrom } from './drive/file-id.js'
export {
  appendGoogleDocText,
  createGoogleDoc,
  googleDocUrl,
  readGoogleDoc,
  type GoogleDocText,
} from './drive/docs.js'
export {
  appendSheetRows,
  describeSpreadsheet,
  googleSheetUrl,
  readSheetRange,
  updateSheetRange,
  type SheetCell,
  type SheetRows,
  type SheetWriteResult,
  type SpreadsheetTab,
} from './drive/sheets.js'
export { readGooglePresentation, type PresentationText } from './drive/slides.js'
export {
  GmailOrganiseError,
  listGmailFolders,
  organiseGmailThreads,
  type GmailOrganiseInput,
  type GmailOrganiseResult,
} from './gmail/organise.js'
