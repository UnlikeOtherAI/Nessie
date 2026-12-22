import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'
import type { AgentMailboxRecord, EmailMessageRecord } from '@nessie/schemas'
import {
  useAgentMailbox, useMailboxConversation, useMailboxConversations, useMailboxFolderAction, useMailboxSearch,
} from '../../../facades/agent-mailbox/hooks'
import { useAgents } from '../../../facades/agents/queries'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { ACTION_LABEL, ACTION_NOTICE, deliveryLabel, MESSAGE_ACTIONS } from '../../../components/features/mailbox/agent-mail-actions'
import { AdminContent, useAdminList } from './AdminContent'

const folders = ['inbox', 'sent', 'quarantine', 'spam'] as const

export default function AgentMailbox({ publish }: AdminPublisher) {
  const { t } = useTranslation('agents')
  const id = useLocation().pathname.split('/')[3]
  const agents = useAgents({ scope: 'all' })
  const agent = agents.data?.find(row => row.id === id)
  const query = useAgentMailbox(id)
  const { state } = useAdminList()
  const open = useOpenRoute()
  const title = t('mailbox.title', { name: agent?.name ?? t('detail.title') })
  const pending = state(query, t('mailbox.loadFailed'))
  if (pending) return <AdminContent publish={publish} title={title} items={pending} />
  if (query.isSuccess && query.data === null) return <AdminContent publish={publish} title={title} items={[
    { id: 'address', kind: 'notice', label: t('mailbox.noAddressHelp') },
    { id: 'access', kind: 'row', label: t('mailbox.openAccess'),
      run: () => void open(`/admin/agents/${id}?tab=access`) },
  ]} />
  if (query.isPlaceholderData || !query.data || query.data.agentId !== id) {
    return <AdminContent publish={publish} title={title}
      items={[{ id: 'missing', kind: 'empty', label: t('mailbox.loadFailed') }]} />
  }
  return <Mailbox key={query.data.id} publish={publish} title={title} mailbox={query.data} />
}

function Mailbox({ mailbox, title, publish }: AdminPublisher & { mailbox: AgentMailboxRecord; title: string }) {
  const { t, i18n } = useTranslation('agents')
  const { t: mail } = useTranslation('mailConnections')
  const { state, footer } = useAdminList()
  const [params, setParams] = useSearchParams()
  const [folder, setFolder] = useTabParam('mailboxFilter', folders, 'inbox', {
    clears: ['conversation', 'message', 'q', 'cursor', 'page', 'trail', 'direction'],
  })
  const held = folder === 'spam' || folder === 'quarantine'
  const query = held ? '' : params.get('q')?.trim() ?? ''
  const conversation = params.get('conversation') ?? undefined
  const message = params.get('message')
  const list = useMailboxConversations(mailbox.agentId, folder)
  const search = useMailboxSearch(mailbox.agentId, query)
  const thread = useMailboxConversation(mailbox.agentId, conversation, folder)
  const action = useMailboxFolderAction(mailbox.agentId)
  const [notice, setNotice] = useState('')
  const change = (patch: Record<string, string | null>) => setParams(current => {
    const next = new URLSearchParams(current)
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    return next
  }, { replace: true })
  const date = new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language,
    { dateStyle: 'medium', timeStyle: 'short' })
  const open = (conversation: string, message: string | null) => {
    action.reset()
    setNotice('')
    change({ conversation, message })
  }
  const items: AdminItem[] = [
    { id: 'address', kind: 'row', label: mailbox.address,
      detail: mailbox.enabled ? undefined : t('email.disabledHelp') },
    { id: 'folder', kind: 'tabs', label: t('mailbox.filter'), selected: folder, choices: folders.map(id => ({
      id, label: t(`mailbox.${id}`), run: () => { setNotice(''); setFolder(id) },
    })) },
  ]
  if (notice) items.push({ id: 'notice', kind: 'notice', label: notice, tone: 'success' })
  if (held) items.push({ id: 'retention', kind: 'notice',
    label: t(folder === 'spam' ? 'mailbox.spamRetention' : 'mailbox.quarantineRetention') })
  else {
    items.push({ id: 'query-' + folder, kind: 'field', form: 'search', label: t('mailbox.search'), value: query })
    items.push({ id: 'search', kind: 'submit', form: 'search', label: t('mailbox.searchButton'), run: values => {
      setNotice('')
      change({ q: values['query-' + folder]?.trim() || null, message: null, conversation: null })
    } })
  }
  const status = query ? state(search, t('mailbox.searchFailed')) : state(list.query, t('mailbox.loadFailed'))
  const results = search.data?.results ?? []
  if (status) items.push(...status)
  else if (query) {
    if (search.isPlaceholderData) items.push({ id: 'waiting', kind: 'loading' })
    else if (!results.length) items.push({ id: 'empty', kind: 'empty', label: t('mailbox.noResults') })
    else results.forEach((row, index) => items.push({
      id: 'result-' + index, kind: 'row', label: row.subject || mail('mail.noSubject'),
      detail: row.snippet, meta: date.format(new Date(row.occurredAt)),
      run: () => open(row.conversationId, row.messageId),
    }))
  } else if (list.query.isPlaceholderData) items.push({ id: 'waiting', kind: 'loading' })
  else {
    if (!list.items.length) items.push({ id: 'empty', kind: 'empty', label: t('mailbox.noConversations') })
    list.items.forEach((row, index) => items.push({
      id: 'thread-' + index, kind: 'row', label: row.subject || mail('mail.noSubject'),
      detail: [row.participants.join(', '), row.snippet, mail('mail.messageCount', { count: row.messageCount }),
        row.awaitingApproval && mail('mail.awaitingApproval'), row.hasBounce && mail('mail.deliveryProblem')]
        .filter(Boolean).join('\n'),
      meta: date.format(new Date(row.lastMessageAt)), run: () => open(row.id, null),
    }))
    items.push(...footer(list))
  }
  let sheet: AdminSheet | undefined
  if (conversation) {
    const pending = state(thread, t('mailbox.conversationFailed'))
    const messages = thread.isSuccess && !thread.isPlaceholderData ? thread.data : []
    const selected = messages.find(row => row.id === message) ?? messages.at(-1)
    const fields: AdminItem[] = pending ?? []
    const close = () => change({ conversation: null, message: null })
    if (!pending && !selected) fields.push({ id: 'none', kind: 'empty', label: t('mailbox.selectConversation') })
    if (selected) {
      if (messages.length > 1) fields.push({ id: 'message', kind: 'select', label: mail('mail.conversation'),
        selected: String(messages.indexOf(selected)), choices: messages.map((row, index) => ({
          id: String(index),
          label: [row.fromName || row.fromAddress, date.format(new Date(row.occurredAt))].join(' · '),
          run: () => { if (!action.isPending) open(conversation, row.id) },
        })).reverse() })
      const inbound = selected.direction === 'inbound'
      const from = inbound ? selected.fromName || selected.fromAddress
        : mail('mail.youAddress', { address: selected.fromAddress })
      fields.push({ id: 'sender', kind: 'row', label: from, meta: date.format(new Date(selected.occurredAt)),
        detail: [inbound && selected.fromName && selected.fromAddress,
          mail('mail.toAddresses', { addresses: selected.toAddresses.join(', ') })].filter(Boolean).join('\n') })
      if (selected.deliveryState) {
        const label = deliveryLabel(selected.deliveryState, mail)
        if (label) fields.push({ id: 'delivery', kind: 'notice', tone: 'warning', label })
      }
      if (inbound && selected.holdReason) fields.push({ id: 'held', kind: 'notice', tone: 'warning',
        label: t(`mailbox.holdReason.${selected.holdReason}`) })
      if (inbound && selected.spamExpiresAt) fields.push({ id: 'expires', kind: 'notice',
        label: t('mailbox.spamExpires', { date: date.format(new Date(selected.spamExpiresAt)) }) })
      fields.push(...bodyItems(selected, mail('mail.remoteImagesBlocked'), mail('mail.loadImages')))
      if (action.isError) fields.push({ id: 'failure', kind: 'notice',
        label: t('mailbox.actionFailed'), tone: 'danger' })
      if (mailbox.canManage && inbound) MESSAGE_ACTIONS[selected.folder].forEach(id => fields.push({
        id, kind: 'button', label: t(ACTION_LABEL[id]), disabled: action.isPending,
        danger: id === 'block' || id === 'spam',
        run: () => action.mutate({ messageId: selected.id, action: id }, { onSuccess: () => {
          setNotice(t(ACTION_NOTICE[id]))
          close()
        } }),
      }))
    }
    sheet = { title: selected ? selected.subject || mail('mail.noSubject') : t('mailbox.loadingMessages'),
      items: fields, close: () => { if (!action.isPending) close() } }
  }
  return <AdminContent publish={publish} title={title} items={items} sheet={sheet} />
}

function bodyItems(row: EmailMessageRecord, blocked: string, load: string): AdminItem[] {
  const html = row.htmlBody || undefined
  const remote = row.direction === 'inbound' && html?.includes('data-blocked-src=')
  const items: AdminItem[] = [{ id: 'body-' + row.id, kind: 'mailBody', value: html ? '' : row.textBody,
    html, checked: row.direction === 'outbound',
    detail: remote ? blocked : undefined, label: remote ? load : undefined }]
  row.attachments.forEach(file => items.push({ id: 'file-' + file.id, kind: 'mailFile', fileId: file.id,
    label: file.filename, mime: file.mime, sizeBytes: file.sizeBytes }))
  return items
}
