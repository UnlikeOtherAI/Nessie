import type { RecipientSuggestion } from './AndroidRecipientChips'
import {
  extractEmailAddress, fallbackUuidV4, splitMailSender, type ComposeDraftSnapshot, type ComposeMode,
  type ConnectedMailAccountRecord, type ConnectedMailConversation, type ConnectedMailForwardedAttachment,
  type ConnectedMailMessage, type ConnectedMailOrganiseAction, type ConnectedMailSource,
} from './mailTypes'

export function buildComposeDraftSeed(input: {
  mode: ComposeMode
  accounts: readonly ConnectedMailAccountRecord[]
  preferredSource?: ConnectedMailSource
  preferredAccountId?: string
  folder?: string
  conversation?: ConnectedMailConversation
  focusMessage?: ConnectedMailMessage
  overrideTo?: string
  subjectOverride?: string
  bodyOverride?: string
  draftId?: string
}): ComposeDraftSnapshot {
  const sendable = input.accounts.filter(acc => acc.canSend)
  const account = sendable.find(acc => acc.source === input.preferredSource && acc.id === input.preferredAccountId)
    ?? sendable[0]
  const selfEmail = account?.address.toLowerCase() ?? ''
  const msg = input.focusMessage ?? input.conversation?.messages.at(-1)
  const baseSubject = input.subjectOverride ?? msg?.subject ?? ''

  let to: string[] = input.overrideTo ? [input.overrideTo.trim().toLowerCase()] : []
  let cc: string[] = []
  let subject = baseSubject
  let body = input.bodyOverride ?? ''
  let forwardedAttachments: ConnectedMailForwardedAttachment[] = []

  if (msg && input.mode === 'reply') {
    const replyTarget = extractEmailAddress(msg.replyTo || msg.from || '')
    if (replyTarget && !to.length) to = [replyTarget]
    subject = /^re:/i.test(baseSubject) ? baseSubject : `Re: ${baseSubject}`
  } else if (msg && input.mode === 'replyAll') {
    const candidates = [
      extractEmailAddress(msg.replyTo || msg.from || ''),
      ...msg.to.map(extractEmailAddress),
    ].filter(addr => addr && addr !== selfEmail)
    to = [...new Set(candidates)]
    if (!to.length && msg.from) {
      const sender = extractEmailAddress(msg.from)
      if (sender) to = [sender]
    }
    cc = [...new Set(msg.cc.map(extractEmailAddress).filter(addr => addr && addr !== selfEmail && !to.includes(addr)))]
    subject = /^re:/i.test(baseSubject) ? baseSubject : `Re: ${baseSubject}`
  } else if (msg && input.mode === 'forward') {
    subject = /^fwd?:/i.test(baseSubject) ? baseSubject : `Fwd: ${baseSubject}`
    const quotedHeader = [
      '---------- Forwarded message ---------',
      msg.from ? `From: ${msg.from}` : '',
      msg.receivedAt ? `Date: ${msg.receivedAt}` : '',
      msg.subject ? `Subject: ${msg.subject}` : '',
      msg.to.length ? `To: ${msg.to.join(', ')}` : '',
    ].filter(Boolean).join('\n')
    const plain = msg.bodyFormat === 'html'
      ? msg.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      : msg.body.trim()
    body = `\n\n${quotedHeader}\n\n${plain}`
    if (account || (input.preferredSource && input.preferredAccountId)) {
      const fwdSource = input.preferredSource ?? account!.source
      const fwdAccount = input.preferredAccountId ?? account!.id
      forwardedAttachments = msg.attachments
        .filter(att => !att.inline)
        .slice(0, 10)
        .map(att => ({
          source: fwdSource,
          accountId: fwdAccount,
          threadId: msg.threadId || input.conversation?.id || '',
          messageId: msg.id,
          attachmentIndex: att.index,
          ...(input.folder ? { folder: input.folder } : {}),
          filename: att.filename,
          sizeBytes: att.sizeBytes,
        }))
    }
  } else if (msg && input.mode === 'new' && msg.deliveryReport?.finalRecipient && !to.length) {
    const failedRecipient = extractEmailAddress(msg.deliveryReport.finalRecipient)
    if (failedRecipient) to = [failedRecipient]
  }

  return {
    mode: input.mode,
    source: account?.source ?? input.preferredSource,
    accountId: account?.id ?? input.preferredAccountId,
    folder: input.folder,
    providerThreadId: input.mode === 'reply' || input.mode === 'replyAll'
      ? (msg?.threadId || input.conversation?.id)
      : undefined,
    inReplyTo: input.mode === 'reply' || input.mode === 'replyAll' ? (msg?.messageId ?? undefined) : undefined,
    draftId: input.draftId,
    idempotencyKey: globalThis.crypto?.randomUUID?.() || fallbackUuidV4(),
    to,
    cc,
    bcc: [],
    subject,
    body,
    includeSignature: true,
    attachments: [],
    documents: [],
    forwardedAttachments,
  }
}

export function extractThreadSuggestions(conversation?: ConnectedMailConversation): RecipientSuggestion[] {
  if (!conversation) return []
  const out = new Map<string, RecipientSuggestion>()
  for (const msg of conversation.messages) {
    for (const raw of [msg.from, ...msg.to, ...msg.cc]) {
      if (!raw) continue
      const addr = extractEmailAddress(raw)
      if (!addr || out.has(addr)) continue
      const split = splitMailSender(raw)
      out.set(addr, { email: addr, name: split.address ? split.name : undefined })
    }
  }
  return [...out.values()]
}

export function inverseOrganiseAction(
  action: ConnectedMailOrganiseAction,
  previousFolder?: string,
): { action: ConnectedMailOrganiseAction; targetFolder?: string } | null {
  switch (action) {
    case 'mark_read': return { action: 'mark_unread' }
    case 'mark_unread': return { action: 'mark_read' }
    case 'flag': return { action: 'unflag' }
    case 'unflag': return { action: 'flag' }
    case 'archive':
    case 'trash':
    case 'move':
      return { action: 'move', targetFolder: previousFolder || 'INBOX' }
    default: return null
  }
}
