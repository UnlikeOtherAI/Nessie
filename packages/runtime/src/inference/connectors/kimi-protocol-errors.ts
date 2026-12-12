/** Exact server diagnostics from Kimi's documented error reference, not intent. */
export const kimiProtocolErrorCode = (status: number, message: string | undefined): string | undefined => {
  if (!message) return undefined
  if (status === 401) {
    if (message.startsWith('Your current subscription does not have access to ')) return 'model_access_denied'
    if (message.startsWith('Your current plan supports only ')) return 'model_context_restricted'
    if (message.startsWith('Your model id does not exist, recognized as other:')) return 'model_not_found'
    if (message.startsWith('The API Key appears to be invalid or may have expired')
      || message === 'Invalid Authentication') return 'invalid_api_key'
  }
  if (status === 403 && (message.startsWith("You've reached your ")
    || message.startsWith("You've reached the "))) return 'insufficient_quota'
  return undefined
}
