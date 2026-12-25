// A local provider draft with a stable action ID. No mail leaves the fixture.
export const draftId = '7d000000-1111-4000-8000-000000000066'

export function draftRecovery(connectionId) {
  const root = '/api/v1/comms/mail'
  const mailbox = root + '/accounts/gmail/' + connectionId
  const draftPath = mailbox + '/drafts/' + draftId
  const actionPath = root + '/send-actions/' + draftId
  const action = { id: draftId, source: 'gmail', connectionId, state: 'draft' }
  let content = { subject: 'Studio estimate', to: ['studio@example.invalid'], body: 'Draft proof', format: 'plain' }
  let refusal = 0
  let hideSource = false
  let restriction = ''
  let submissions = 0
  return {
    state: () => ({ id: draftId, state: action.state, submissions }),
    control(name) {
      switch (name) {
        case 'mail-draft-gone': refusal = 404; break
        case 'mail-draft-offline': refusal = 503; break
        case 'mail-source-gone': hideSource = true; break
        case 'mail-draft-html': restriction = 'html'; break
        case 'mail-draft-attachment': restriction = 'attachment'; break
        case 'mail-draft-discarded': action.state = 'discarded'; break
        case 'mail-patch-uncertain': restriction = 'unknown-patch'; break
        case 'mail-draft-uncertain': action.state = 'update_unknown'; break
        case 'mail-restore':
          refusal = 0
          hideSource = false
          restriction = ''
          if (['update_unknown', 'discarded'].includes(action.state)) action.state = 'draft'
          break
        default: return false
      }
      return true
    },
    handle(path, method, request, json, error) {
      if (method === 'GET' && hideSource && path === mailbox + '/threads/thread-1') {
        return error(404, 'NOT_FOUND', 'Message removed')
      }
      if (path === draftPath) {
        if (!refusal && action.state === 'discarded') return error(502, 'PROVIDER_FAILED', 'Draft unavailable')
        if (refusal || !['draft', 'update_unknown'].includes(action.state)) return error(refusal || 404, 'NOT_AVAILABLE', 'Draft unavailable')
        if (method === 'GET') return json({ ...content, action, editable: restriction !== 'html',
          attachments: restriction === 'attachment' ? [{ filename: 'Colour proof.pdf' }] : [] })
        if (method === 'PATCH' && restriction === 'unknown-patch' && action.state === 'draft') {
          action.state = 'update_unknown'
          return error(409, 'DRAFT_NOT_SENDABLE', 'Unconfirmed update')
        }
        if (action.state !== 'draft' || restriction) return error(409, 'DRAFT_NOT_SENDABLE', 'Inspect Gmail')
        if (method === 'PATCH') {
          content = request.postDataJSON()
          return json({ ...action, contentFingerprint: 'studio-revision' })
        }
      }
      if (path === mailbox + '/send' && method === 'POST' && request.postDataJSON().draftId === draftId) {
        submissions++
        if (action.state !== 'draft' || request.postDataJSON().expectedFingerprint !== 'studio-revision') {
          return error(409, 'STALE_DRAFT', 'Already submitted or changed')
        }
        action.state = 'held'
        action.sendAfter = new Date(Date.now() + 120_000).toISOString()
        return error(502, 'UNCONFIRMED', 'Lost response after acceptance')
      }
      if (path === actionPath && method === 'GET') return json(action)
      if (path === actionPath + '/undo' && method === 'POST' && action.state === 'held') {
        action.state = 'undone'
        return json(action)
      }
      return false
    },
  }
}
