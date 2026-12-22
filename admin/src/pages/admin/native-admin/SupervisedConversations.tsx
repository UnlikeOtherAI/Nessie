import type { SupervisedConversation } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import {
  useSupervisedConversationMessages, useSupervisedConversations, useSupervisedFiles, useSupervisedMemories,
} from '../../../facades/supervision/hooks'
import { useUsers } from '../../../facades/users/hooks'
import { agentMessageDisplayText } from '../../../i18n/agent-failure-notice'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { downloadAuthedPath } from '../../../lib/uploads'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useMutation } from '../../../providers/useContentMutation'
import { shownAgentName, useFamilyAssistantName } from '../../../components/shared/assistant-name'
import { useSupervisionCopy } from '../../../components/features/supervision/supervision-copy'
import { supervisedFiles } from '../../../facades/supervision/files'
import { AdminContent, useAdminList } from './AdminContent'

export default function SupervisedConversations({ publish }: AdminPublisher) {
  const { copy, ready } = useSupervisionCopy()
  const { me } = useAuthSession()
  const admin = useIsOrganizationAdmin()
  const location = useLocation()
  const id = location.pathname.split('/')[3]
  if (!ready) return null
  if (!admin || !me?.context.teamId || !id || me.user.id === id) return <AdminContent
    publish={publish}
    title={copy('reader.conversations')} items={[{ id: 'denied', kind: 'empty', label: copy('reader.loadFailed') }]} />
  const thread = new URLSearchParams(location.search).get('conversation')
  return <Reader publish={publish} user={id} initial={thread} key={location.pathname + location.search} />
}

function Reader({ user, initial, publish }: AdminPublisher & { user: string; initial: string | null }) {
  const { copy, language } = useSupervisionCopy()
  const { state } = useAdminList()
  const users = useUsers()
  const navigate = useOpenRoute()
  const assistant = useFamilyAssistantName()
  const query = useSupervisedConversations(user)
  const [selection, select] = useState(initial)
  const current = query.isSuccess && query.isFetchedAfterMount ? query.data : undefined
  const title = (row: SupervisedConversation) => row.title ?? (row.kind === 'group' ? row.roomLabel : names(row))
  const names = (row: SupervisedConversation) => row.agents.map(a => shownAgentName(a, assistant)).join(', ')
  const chosen = current?.items.find(row => row.threadId === selection)
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' })
  const name = userDisplayLabel(users.data?.find(person => person.id === user)?.displayName)
  const items: AdminItem[] = [
    { id: 'notice', kind: 'notice', label: copy('reader.readOnly', { name }) },
    { id: 'alerts', kind: 'row', label: copy('reader.alertSettings'),
      run: () => void navigate('/admin/personal/notifications') },
  ]
  if (!current) {
    items.push(...(state(query, copy('reader.loadFailed')) ?? [{ id: 'loading', kind: 'loading' } as const]))
  } else {
    if (!current.items.length) items.push({ id: 'empty', kind: 'empty', label: copy('reader.empty', { name }) })
    current.items.forEach((row, index) => {
      const agents = names(row)
      const source = copy(row.kind === 'group' ? 'reader.group' : 'reader.withAgents', { agents })
      items.push({ kind: 'row', id: 'thread-' + index, label: title(row), avatar: !!row.agents.length,
        detail: [source, date.format(new Date(row.lastMessageAt)), row.unchecked && copy('reader.uncheckedHint')]
          .filter(Boolean).join('\n'), meta: row.unchecked ? copy('reader.unchecked') : undefined,
        run: () => select(row.threadId) })
    })
    if (current.truncated) items.push({ id: 'truncated', kind: 'notice', label: copy('reader.truncated') })
    items.push({ id: 'memories', kind: 'row', label: copy('reader.memories'),
      detail: copy('reader.memoriesHint', { name }), run: () => select('memories') })
  }
  const close = () => select(null)
  const screen = { publish, title: copy('reader.title', { name }), items }
  const sheet: AdminSheet = { close, title: chosen ? title(chosen) : copy('reader.memories'),
    items: [{ id: 'readonly', kind: 'notice', label: copy('reader.readOnlyBadge') }] }
  // A deep link is only a selection. Never read a thread missing from the current authorised list.
  if (current && selection === 'memories') return <Memories {...screen} user={user} name={name} sheet={sheet} />
  if (chosen) return <Messages key={chosen.threadId} {...screen} user={user} row={chosen} sheet={sheet} />
  return <AdminContent {...screen} />
}

type ReaderPage = AdminPublisher & { user: string; title: string; items: AdminItem[]; sheet: AdminSheet }

function Memories({ user, name, sheet, ...screen }: ReaderPage & { name: string }) {
  const { copy, language } = useSupervisionCopy()
  const { state } = useAdminList()
  const query = useSupervisedMemories(user)
  const data = query.isSuccess && query.isFetchedAfterMount ? query.data : undefined
  const items = [...sheet.items]
  if (!data) items.push(...(state(query, copy('reader.loadFailed')) ?? [{ id: 'loading', kind: 'loading' } as const]))
  else {
    const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' })
    if (data.memoryService === 'unavailable') items.push({ id: 'service', kind: 'notice',
      label: copy('reader.memoryServiceUnavailable') })
    if (!data.items.length) items.push({ id: 'empty', kind: 'empty', label: copy('reader.memoriesEmpty', { name }) })
    data.items.forEach((memory, index) => items.push({ kind: 'row', id: 'memory-' + index, label: memory.text,
      detail: [memory.agent?.name, memory.createdAt && date.format(new Date(memory.createdAt))]
        .filter(Boolean).join(' · ') }))
  }
  return <AdminContent {...screen} sheet={{ ...sheet, items }} />
}

function Messages({ user, row, sheet, ...screen }: ReaderPage & { row: SupervisedConversation }) {
  const { copy, language } = useSupervisionCopy()
  const { t } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const { token } = useAuthSession()
  const assistant = useFamilyAssistantName()
  const { state } = useAdminList()
  const query = useSupervisedConversationMessages(user, row.threadId)
  const messages = query.isSuccess && query.isFetchedAfterMount
    ? query.messages.filter(message => message.threadId === row.threadId) : []
  const paths = supervisedFiles(user, row.threadId)
  const attached = messages.filter(message =>
    !message.restricted && !message.deletedAt && (message.attachmentCount ?? 1) > 0)
  const files = useSupervisedFiles(user, row.threadId, attached.map(message => message.id))
  const filesByMessage = new Map(attached.map((message, index) => [message.id, files[index]]))
  const download = useMutation({ mutationFn: (file: { id: string; filename: string }) =>
    downloadAuthedPath(paths.filePath(file.id), file.filename, token) })
  const items = [...sheet.items]
  const pending = state(query, copy('reader.loadFailed'))
  if (pending) items.push(...pending)
  else if (!query.isFetchedAfterMount) items.push({ id: 'loading', kind: 'loading' })
  else {
    if (query.hasNextPage) items.push({ id: 'earlier', kind: 'button', disabled: query.isFetchingNextPage,
      label: copy('reader.earlier'), run: () => void query.fetchNextPage() })
    if (!messages.length) items.push({ id: 'empty', kind: 'empty', label: copy('reader.noMessages') })
    const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' })
    messages.forEach((message, index) => {
      const agent = row.agents.find(entry => entry.id === message.agentId)
      const author = message.role === 'system' ? t('child.systemName')
        : message.role === 'assistant' ? agent ? shownAgentName(agent, assistant) : t('child.genericAgent')
          : userDisplayLabel(message.author?.displayName)
      const text = message.deletedAt ? t('messageFeed.deleted') : message.restricted ? t('child.restrictedWithheld')
        : agentMessageDisplayText(message)
      const id = 'message-' + index
      items.push({ kind: 'row', id, label: author, detail: text, meta: date.format(new Date(message.createdAt)) })
      const attachments = filesByMessage.get(message.id)
      if (!attachments) return
      if (attachments.isError) items.push({ kind: 'button', id: id + '-retry',
        label: copy('reader.loadFailed'), run: () => void attachments.refetch() })
      if (!attachments.isSuccess || !attachments.isFetchedAfterMount) return
      attachments.data.forEach((file, position) => {
        const selected = download.variables?.id === file.id
        const portrait = file.hasThumbnail ? paths.thumbnailPath(file.id)
          : file.kind === 'image' ? paths.filePath(file.id) : undefined
        items.push({ kind: 'row', id: id + '-file-' + position, label: file.filename, avatar: !!portrait, portrait,
          detail: common(selected && download.isError ? 'attachment.downloadFailed'
            : selected && download.isPending ? 'attachment.downloading' : 'attachment.download'),
          run: download.isPending ? undefined : () => download.mutate(file) })
      })
    })
  }
  return <AdminContent {...screen} sheet={{ ...sheet, items }} />
}
