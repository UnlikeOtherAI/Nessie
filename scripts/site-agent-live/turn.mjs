/** Arm the actual chat response before clicking; a fast turn need never expose the transient Stop button. */
export const sendLiveMessage = async ({ page, frame, publicId, message, messageLabel, sendLabel }) => {
  await frame.getByRole('textbox', { name: messageLabel }).fill(message)
  const received = page.waitForResponse((response) => {
    const request = response.request()
    return request.method() === 'POST' && new URL(response.url()).pathname === `/api/site-agent/embed/${publicId}/chat`
      && request.frame() === frame
  }, { timeout: 5 * 60_000 }).catch(() => null)
  await frame.getByRole('button', { name: sendLabel }).click()
  const response = await received
  if (!response || await response.finished()) {
    throw Object.assign(new Error('CHAT_RESPONSE_INCOMPLETE'), { code: 'CHAT_RESPONSE_INCOMPLETE' })
  }
}
