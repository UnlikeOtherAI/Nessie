import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { StyleSheet, Switch, Text, View } from 'react-native'
import { label, record, records, string as text, type ChatRecord } from '../conversation-model'
import { byId } from '../workspace-data'
import type { ChatSession } from '../session'
import {
  ChatButton, colors, WorkspaceGroup, WorkspaceInput, WorkspaceRow, WorkspaceSheet, WorkspaceStatus, WorkspaceText,
  workspaceStyles,
} from '../WorkspacePrimitives'
import { mailText } from './mailStrings'
import {
  formatByteSize, isSharedConfirmationError, type ConnectedMailAttachment, type ConnectedMailScope,
  type ConnectedMailSource,
} from './mailTypes'

export { AndroidAskAgentSheet } from './AndroidAskAgentSheet'

export type FinanceAttachmentChoice = ConnectedMailAttachment & { messageId: string }

function PersonalConfirmationCard({
  palette, body, busy, onConfirm,
}: {
  palette: Record<string, string>; body: string; busy: boolean; onConfirm: () => void
}) {
  const t = (key: string) => mailText(palette, key)
  const theme = colors(palette)
  return (
    <View style={[styles.warnBox, { backgroundColor: theme.controlSurface, borderColor: theme.warning }]}>
      <View style={styles.warnHeader}>
        <MaterialIcons name="lock-outline" size={18} color={theme.warning} />
        <Text style={[styles.warnTitle, { color: theme.ink }]}>{t('Personal mailbox confirmation')}</Text>
      </View>
      <Text style={[styles.warnBody, { color: theme.muted }]}>{body}</Text>
      <ChatButton palette={palette} title={t('Confirm & Share')} emphasis disabled={busy} onPress={onConfirm} />
    </View>
  )
}

export function AndroidCreateTicketSheet({
  api, palette, source, accountId, threadId, folder, accountScope, defaultTitle, hasAttachments,
  onClose, onDone,
}: {
  api: ChatSession; palette: Record<string, string>
  source: ConnectedMailSource; accountId: string; threadId: string; folder?: string
  accountScope: ConnectedMailScope; defaultTitle: string; hasAttachments: boolean
  onClose: () => void; onDone: (message: string) => void
}) {
  const t = useCallback((key: string) => mailText(palette, key), [palette])
  const theme = colors(palette)
  const [projects, setProjects] = useState<ChatRecord[]>([])
  const [projectId, setProjectId] = useState('')
  const [title, setTitle] = useState(defaultTitle)
  const [description, setDescription] = useState('')
  const [includeAttachments, setIncludeAttachments] = useState(hasAttachments)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [needsConfirm, setNeedsConfirm] = useState(false)
  const [problem, setProblem] = useState<unknown>()

  useEffect(() => {
    let alive = true
    void api.get('/api/v1/tasks/projects').then(raw => {
      if (!alive) return
      const list = records(raw)
      setProjects(list)
      if (list.length > 0) setProjectId(byId(list[0]!))
      setLoading(false)
    }).catch(err => {
      if (alive) { setProblem(err); setLoading(false) }
    })
    return () => { alive = false }
  }, [api])

  const submit = async (confirmSharedProject: boolean) => {
    if (!projectId || busy) return
    if (accountScope === 'personal' && !confirmSharedProject) {
      setNeedsConfirm(true)
      return
    }
    setBusy(true)
    setProblem(undefined)
    try {
      const path = `/api/v1/comms/mail/accounts/${encodeURIComponent(source)}/${encodeURIComponent(accountId)}`
        + `/threads/${encodeURIComponent(threadId)}/create-ticket`
      await api.request(path, 'POST', {
        ...(folder ? { folder } : {}),
        projectId,
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        includeAttachments,
        ...(confirmSharedProject ? { confirmSharedProject: true } : {}),
      })
      onDone(t('Ticket created'))
      onClose()
    } catch (error) {
      if (isSharedConfirmationError(error)) setNeedsConfirm(true)
      else setProblem(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <WorkspaceSheet palette={palette} title={t('Create Project Ticket')}
      onClose={() => { if (!busy) onClose() }}
      leading={<ChatButton palette={palette} title={t('Cancel')} disabled={busy} onPress={onClose} />}
      trailing={<ChatButton palette={palette} title={t('Create')} emphasis
        disabled={busy || !projectId} onPress={() => { void submit(needsConfirm) }} />}>
      <WorkspaceStatus palette={palette} problem={problem} pending={loading} />
      {needsConfirm ? (
        <PersonalConfirmationCard palette={palette} busy={busy}
          body={t('This email lives in an Only you personal mailbox. Confirm sharing it with this team project.')}
          onConfirm={() => { void submit(true) }} />
      ) : null}
      <WorkspaceInput palette={palette} value={title} onChangeText={setTitle}
        placeholder={t('Title')} editable={!busy} />
      <WorkspaceInput palette={palette} multiline value={description} onChangeText={setDescription}
        placeholder={t('Description')} editable={!busy} style={styles.notes} />
      {hasAttachments ? (
        <View style={styles.switchRow}>
          <WorkspaceText palette={palette}>{t('Include attachments')}</WorkspaceText>
          <Switch value={includeAttachments} onValueChange={setIncludeAttachments} disabled={busy}
            thumbColor={includeAttachments ? theme.accent : theme.muted}
            trackColor={{ true: theme.selection, false: theme.divider }} />
        </View>
      ) : null}
      <View style={workspaceStyles.stack}>
        <WorkspaceText palette={palette} heading muted>{t('Select a project')}</WorkspaceText>
        <WorkspaceGroup palette={palette}>
          {projects.map(project => {
            const id = byId(project)
            return <WorkspaceRow key={id} palette={palette} title={label(project)}
              selected={id === projectId} onPress={() => setProjectId(id)} />
          })}
        </WorkspaceGroup>
      </View>
    </WorkspaceSheet>
  )
}

export function AndroidSendToFinanceSheet({
  api, palette, source, accountId, threadId, folder, accountScope, attachments, onClose, onNavigate, onDone,
}: {
  api: ChatSession; palette: Record<string, string>
  source: ConnectedMailSource; accountId: string; threadId: string; folder?: string
  accountScope: ConnectedMailScope; attachments: readonly FinanceAttachmentChoice[]
  onClose: () => void; onNavigate: (path: string) => void; onDone: (message: string) => void
}) {
  const t = useCallback((key: string) => mailText(palette, key), [palette])
  const [selectedKey, setSelectedKey] = useState(
    attachments[0] ? `${attachments[0].messageId}:${attachments[0].index}` : '',
  )
  const [note, setNote] = useState('')
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [needsConfirm, setNeedsConfirm] = useState(false)
  const [createdPath, setCreatedPath] = useState('')
  const [problem, setProblem] = useState<unknown>()

  const selected = attachments.find(item => `${item.messageId}:${item.index}` === selectedKey)

  const submit = async (confirmSharedFinance: boolean) => {
    if (!selected || busy) return
    if (accountScope === 'personal' && !confirmSharedFinance) {
      setNeedsConfirm(true)
      return
    }
    setBusy(true)
    setProblem(undefined)
    try {
      const path = `/api/v1/comms/mail/accounts/${encodeURIComponent(source)}/${encodeURIComponent(accountId)}`
        + `/threads/${encodeURIComponent(threadId)}/send-to-finance`
      const res = record(await api.request(path, 'POST', {
        ...(folder ? { folder } : {}),
        messageId: selected.messageId,
        attachmentIndex: selected.index,
        ...(amount.trim() ? { amount: amount.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(confirmSharedFinance ? { confirmSharedFinance: true } : {}),
      }))
      onDone(t('Sent to Finance'))
      const financePath = text(res.path)
      if (financePath) setCreatedPath(financePath)
      else onClose()
    } catch (error) {
      if (isSharedConfirmationError(error)) setNeedsConfirm(true)
      else setProblem(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <WorkspaceSheet palette={palette} title={t('Send to Finance')}
      onClose={() => { if (!busy) onClose() }}
      leading={<ChatButton palette={palette} title={t('Cancel')} disabled={busy} onPress={onClose} />}
      trailing={createdPath
        ? <ChatButton palette={palette} title={t('Open in Finance')} emphasis
          onPress={() => { onClose(); onNavigate(createdPath) }} />
        : <ChatButton palette={palette} title={t('Send to Finance')} emphasis
          disabled={busy || !selected} onPress={() => { void submit(needsConfirm) }} />}>
      <WorkspaceStatus palette={palette} problem={problem} pending={busy} />
      <WorkspaceText palette={palette} muted>{t('PDF, JPEG, or PNG up to 10 MiB')}</WorkspaceText>
      {needsConfirm ? (
        <PersonalConfirmationCard palette={palette} busy={busy}
          body={t('This attachment comes from an Only you personal mailbox. Confirm sending it to team Finance.')}
          onConfirm={() => { void submit(true) }} />
      ) : null}
      <WorkspaceInput palette={palette} value={amount} onChangeText={setAmount}
        placeholder={t('Amount (optional)')} keyboardType="decimal-pad" editable={!busy} />
      <WorkspaceInput palette={palette} value={note} onChangeText={setNote}
        placeholder={t('Description')} editable={!busy} />
      <View style={workspaceStyles.stack}>
        <WorkspaceText palette={palette} heading muted>{t('Select an attachment')}</WorkspaceText>
        <WorkspaceGroup palette={palette}>
          {attachments.map(item => {
            const key = `${item.messageId}:${item.index}`
            return <WorkspaceRow key={key} palette={palette} title={item.filename}
              preview={`${item.contentType} · ${formatByteSize(item.sizeBytes)}`}
              selected={key === selectedKey} onPress={() => setSelectedKey(key)} />
          })}
        </WorkspaceGroup>
      </View>
    </WorkspaceSheet>
  )
}

export function AndroidShareChannelSheet({
  api, palette, source, accountId, threadId, folder, accountScope, onClose, onNavigate, onDone,
}: {
  api: ChatSession; palette: Record<string, string>
  source: ConnectedMailSource; accountId: string; threadId: string; folder?: string
  accountScope: ConnectedMailScope; onClose: () => void; onNavigate: (path: string) => void
  onDone: (message: string) => void
}) {
  const t = useCallback((key: string) => mailText(palette, key), [palette])
  const theme = colors(palette)
  const [channels, setChannels] = useState<ChatRecord[]>([])
  const [channelId, setChannelId] = useState('')
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const [includeExcerpt, setIncludeExcerpt] = useState(accountScope !== 'personal')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [needsConfirm, setNeedsConfirm] = useState(false)
  const [sharedPath, setSharedPath] = useState('')
  const [problem, setProblem] = useState<unknown>()

  useEffect(() => {
    let alive = true
    void api.get('/api/v1/messaging/channels').then(raw => {
      if (!alive) return
      const list = records(raw).filter(ch => text(ch.systemChannelType) !== 'client_channel')
      setChannels(list)
      if (list.length > 0) setChannelId(byId(list[0]!))
      setLoading(false)
    }).catch(err => {
      if (alive) { setProblem(err); setLoading(false) }
    })
    return () => { alive = false }
  }, [api])

  const visibleChannels = useMemo(() => {
    const q = query.trim().toLocaleLowerCase()
    return q ? channels.filter(ch => label(ch).toLocaleLowerCase().includes(q)) : channels
  }, [channels, query])

  const submit = async (confirmSharedChannel: boolean) => {
    if (!channelId || busy) return
    if (accountScope === 'personal' && includeExcerpt && !confirmSharedChannel) {
      setNeedsConfirm(true)
      return
    }
    setBusy(true)
    setProblem(undefined)
    try {
      const path = `/api/v1/comms/mail/accounts/${encodeURIComponent(source)}/${encodeURIComponent(accountId)}`
        + `/threads/${encodeURIComponent(threadId)}/share-channel`
      const res = record(await api.request(path, 'POST', {
        ...(folder ? { folder } : {}),
        channelId,
        includeExcerpt,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(confirmSharedChannel ? { confirmSharedChannel: true } : {}),
      }))
      onDone(t('Shared in channel'))
      const targetPath = text(res.path)
      if (targetPath) setSharedPath(targetPath)
      else onClose()
    } catch (error) {
      if (isSharedConfirmationError(error)) setNeedsConfirm(true)
      else setProblem(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <WorkspaceSheet palette={palette} title={t('Share in Channel')}
      onClose={() => { if (!busy) onClose() }}
      leading={<ChatButton palette={palette} title={t('Cancel')} disabled={busy} onPress={onClose} />}
      trailing={sharedPath
        ? <ChatButton palette={palette} title={t('Open in Channels')} emphasis
          onPress={() => { onClose(); onNavigate(sharedPath) }} />
        : <ChatButton palette={palette} title={t('Share in Channel')} emphasis
          disabled={busy || !channelId} onPress={() => { void submit(needsConfirm) }} />}>
      <WorkspaceStatus palette={palette} problem={problem} pending={loading} />
      {needsConfirm ? (
        <PersonalConfirmationCard palette={palette} busy={busy}
          body={t('This excerpt comes from an Only you personal mailbox. Confirm posting an excerpt into this shared channel.')}
          onConfirm={() => { void submit(true) }} />
      ) : null}
      <WorkspaceInput palette={palette} multiline value={note} onChangeText={setNote}
        placeholder={t('Message')} editable={!busy} style={styles.notes} />
      <View style={styles.switchRow}>
        <WorkspaceText palette={palette}>{t('Include email excerpt')}</WorkspaceText>
        <Switch value={includeExcerpt} onValueChange={value => { setNeedsConfirm(false); setIncludeExcerpt(value) }}
          disabled={busy} thumbColor={includeExcerpt ? theme.accent : theme.muted}
          trackColor={{ true: theme.selection, false: theme.divider }} />
      </View>
      <WorkspaceInput palette={palette} value={query} onChangeText={setQuery}
        placeholder={t('Search channels')} editable={!busy} />
      <View style={workspaceStyles.stack}>
        <WorkspaceText palette={palette} heading muted>{t('Select a channel')}</WorkspaceText>
        <WorkspaceGroup palette={palette}>
          {visibleChannels.slice(0, 30).map(ch => {
            const id = byId(ch)
            return <WorkspaceRow key={id} palette={palette} title={label(ch)}
              selected={id === channelId} onPress={() => { setNeedsConfirm(false); setChannelId(id) }} />
          })}
        </WorkspaceGroup>
      </View>
    </WorkspaceSheet>
  )
}

const styles = StyleSheet.create({
  warnBox: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 8 },
  warnHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  warnTitle: { fontSize: 15, fontWeight: '700' },
  warnBody: { fontSize: 13, lineHeight: 19 },
  notes: { minHeight: 72, textAlignVertical: 'top' },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
})
