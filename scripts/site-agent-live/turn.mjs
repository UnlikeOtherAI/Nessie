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

/** Use only this completed turn's projected receipts; an error DTO says nothing about raw model fields. */
export const waitForLiveProcedureProposal = async ({ frame, receipts }) => {
  const answer = receipts.findLast((receipt) => receipt.operation === 'chat' && receipt.method === 'POST')
  const fail = (code) => { throw Object.assign(new Error(code), { code }) }
  if (!answer || answer.status !== 200 || typeof answer.procedureCandidatePresent !== 'boolean') {
    fail('PROCEDURE_PROPOSAL_RESPONSE_UNAVAILABLE')
  }
  if (answer.canTeach !== true) fail('PROCEDURE_TEACHER_UNAVAILABLE')
  if (!answer.procedureCandidatePresent) fail('PROCEDURE_PROPOSAL_MISSING')
  try { await frame.getByTestId('site-agent-procedure').waitFor({ state: 'visible', timeout: 45_000 }) }
  catch { fail('PROCEDURE_PROPOSAL_NOT_VISIBLE') }
  return answer
}
