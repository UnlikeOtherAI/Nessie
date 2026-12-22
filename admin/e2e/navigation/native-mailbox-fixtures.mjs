export function createMailboxFixtures({ id, date, agent }) {
  const record = { message: id(81), thread: id(82), manage: false, enabled: false, writes: [] }
  const path = '/api/v1/comms/agents/' + agent.id + '/mailbox'
  const thread = { id: record.thread, subject: 'Review this proof', participants: ['Studio'],
    threadId: id(83), lastMessageAt: date, messageCount: 1, snippet: 'First draft', awaitingApproval: false, hasBounce: false }
  record.respond = (request, result) => {
    const { pathname, searchParams } = new URL(request.url())
    if (pathname === '/api/v1/agents' && searchParams.get('scope') === 'all') return result([agent])
    if (pathname === path) return result({ id: id(80), agentId: agent.id, address: 'studio@example.test',
      enabled: true, canManage: record.manage })
    if (!pathname.startsWith(path + '/')) return
    const resource = pathname.slice(path.length)
    if (request.method() === 'POST') {
      record.writes.push(resource)
      return result({ messageId: record.message, folder: 'inbox' })
    }
    if (resource === '/conversations') return result([thread], {
      total: 1, hasMore: false, nextCursor: null, prevCursor: null,
    })
    if (resource === '/search') return result({ results: [{ ...thread, messageId: record.message, occurredAt: date,
      conversationId: thread.id }] })
    if (resource === '/conversations/' + thread.id + '/messages') {
      const folder = searchParams.get('filter') || 'inbox'
      return result([{ id: record.message, folder, subject: thread.subject, occurredAt: date,
        direction: 'inbound', fromAddress: 'alex@example.test', toAddresses: ['studio@example.test'],
        textBody: 'Review the attached draft.', htmlBody: '<p>Review the draft.</p><img data-blocked-src="https://example.invalid/no.png">',
        holdReason: folder === 'quarantine' ? 'sender_unverified' : null,
        attachments: [{ id: id(84), filename: 'Proof.pdf', mime: 'application/pdf', sizeBytes: '2048' }] }])
    }
  }
  return record
}
