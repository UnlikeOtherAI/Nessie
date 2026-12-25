const supervisionPath = (userId: string, threadId: string): string =>
  `/api/v1/identity/people/${encodeURIComponent(userId)}/supervision/conversations/${encodeURIComponent(threadId)}`

/** The conversation's files, through the supervisors' own routes: the ordinary check is never widened. */
export const supervisedFiles = (userId: string, threadId: string) => ({
  listPath: (messageId: string) =>
    `${supervisionPath(userId, threadId)}/messages/${encodeURIComponent(messageId)}/attachments`,
  filePath: (attachmentId: string) =>
    `${supervisionPath(userId, threadId)}/attachments/${encodeURIComponent(attachmentId)}`,
  thumbnailPath: (attachmentId: string) =>
    `${supervisionPath(userId, threadId)}/attachments/${encodeURIComponent(attachmentId)}/thumbnail`,
})
