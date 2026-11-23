// Kept apart from `task-attachments.ts` so the image renderer every screen
// loads, and email media, read the path form and not the ticket-file schemas.
// docs/standards/build-and-release.md → "Hosted admin delivery and the bundle budget"

/** The one URL form inline images take; the renderer and editor match it. */
export const INLINE_ATTACHMENT_PATH = /^\/api\/attachments\/([0-9a-f-]{36})$/

/** The inline-image path for an attachment id — what the editor inserts. */
export const inlineAttachmentPath = (attachmentId: string): string =>
  `/api/attachments/${attachmentId}`
