import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import { label, record, records, string as text } from '../conversation-model'
import type { ChatSession } from '../session'
import {
  ChatButton, colors, WorkspaceGroup, WorkspaceInput, WorkspaceRow, WorkspaceSheet, WorkspaceStatus, WorkspaceText,
  workspaceStyles,
} from '../WorkspacePrimitives'
import { AndroidDocumentPickerSheet } from './AndroidDocumentPickerSheet'
import { AndroidRecipientChips, type RecipientSuggestion } from './AndroidRecipientChips'
import { newMailIdempotencyKey, pickAndUploadComposeFiles } from './mailAttachmentBridge'
import { mailText } from './mailStrings'
import {
  formatByteSize, isValidEmailRecipient, type ComposeDraftSnapshot, type ConnectedMailAccountRecord,
  type ConnectedMailSource, type HeldSendState,
} from './mailTypes'

type Selection = { start: number; end: number }

export function AndroidMailComposeSheet({
  api, palette, accounts, initialDraft, extraSuggestions = [], onClose, onSent,
}: {
  api: ChatSession; palette: Record<string, string>
  accounts: readonly ConnectedMailAccountRecord[]
  initialDraft: ComposeDraftSnapshot
  extraSuggestions?: readonly RecipientSuggestion[]
  onClose: () => void
  onSent: (held: HeldSendState | null, message: string) => void
}) {
  const t = useCallback((key: string) => mailText(palette, key), [palette])
  const theme = colors(palette)
  const sendAccounts = useMemo(() => accounts.filter(acc => acc.canSend), [accounts])
  const defaultAccount = useMemo(
    () => sendAccounts.find(a => a.source === initialDraft.source && a.id === initialDraft.accountId)
      ?? sendAccounts[0],
    [initialDraft.accountId, initialDraft.source, sendAccounts],
  )
  const [accountKey, setAccountKey] = useState(defaultAccount ? `${defaultAccount.source}:${defaultAccount.id}` : '')
  const [to, setTo] = useState<string[]>(initialDraft.to)
  const [cc, setCc] = useState<string[]>(initialDraft.cc)
  const [bcc, setBcc] = useState<string[]>(initialDraft.bcc)
  const [showCcBcc, setShowCcBcc] = useState(initialDraft.cc.length > 0 || initialDraft.bcc.length > 0)
  const [subject, setSubject] = useState(initialDraft.subject)
  const [body, setBody] = useState(initialDraft.body)
  const [includeSignature, setIncludeSignature] = useState(initialDraft.includeSignature)
  const [attachments, setAttachments] = useState(initialDraft.attachments)
  const [documents, setDocuments] = useState(initialDraft.documents)
  const [forwardedAttachments, setForwardedAttachments] = useState(initialDraft.forwardedAttachments)
  const [draftId, setDraftId] = useState(initialDraft.draftId ?? '')
  const [fingerprint, setFingerprint] = useState(initialDraft.expectedFingerprint ?? '')
  const [idempotencyKey, setIdempotencyKey] = useState(initialDraft.idempotencyKey || newMailIdempotencyKey())
  const [selection, setSelection] = useState<Selection>({
    start: initialDraft.body.length,
    end: initialDraft.body.length,
  })
  const [showFromPicker, setShowFromPicker] = useState(false)
  const [showDocsPicker, setShowDocsPicker] = useState(false)
  const [suggestions, setSuggestions] = useState<RecipientSuggestion[]>([...extraSuggestions])
  const [draftStatus, setDraftStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [attBusy, setAttBusy] = useState(false)
  const [problem, setProblem] = useState<unknown>()
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isReplyLocked = initialDraft.mode === 'reply' || initialDraft.mode === 'replyAll'

  const activeAccount = useMemo(
    () => sendAccounts.find(a => `${a.source}:${a.id}` === accountKey) ?? sendAccounts[0],
    [accountKey, sendAccounts],
  )

  useEffect(() => {
    let alive = true
    void api.get('/api/v1/identity/users').then(raw => {
      if (!alive) return
      const users = records(raw).flatMap(u => {
        const email = text(u.email).trim().toLowerCase()
        return isValidEmailRecipient(email) ? [{ email, name: label(u) }] : []
      })
      const byEmail = new Map<string, RecipientSuggestion>()
      for (const s of [...extraSuggestions, ...users]) {
        const key = s.email.toLowerCase()
        if (isValidEmailRecipient(key) && !byEmail.has(key)) byEmail.set(key, { email: key, name: s.name })
      }
      setSuggestions([...byEmail.values()])
    }).catch(() => undefined)
    return () => { alive = false }
  }, [api, extraSuggestions])

  const snapshot = useMemo<ComposeDraftSnapshot>(() => ({
    ...initialDraft,
    source: activeAccount?.source,
    accountId: activeAccount?.id,
    idempotencyKey,
    draftId: draftId || undefined,
    expectedFingerprint: fingerprint || undefined,
    to, cc, bcc, subject, body, includeSignature,
    attachments, documents, forwardedAttachments,
  }), [
    activeAccount?.id, activeAccount?.source, attachments, bcc, body, cc, documents,
    draftId, fingerprint, forwardedAttachments, idempotencyKey, includeSignature,
    initialDraft, subject, to,
  ])

  useEffect(() => {
    const cacheKey = `mail-compose:${initialDraft.mode}:${initialDraft.providerThreadId ?? 'new'}`
    api.drafts.set(cacheKey, snapshot)
  }, [api.drafts, initialDraft.mode, initialDraft.providerThreadId, snapshot])

  const buildComposeBody = useCallback(() => ({
    includeSignature,
    format: 'rich' as const,
    ...(attachments.length ? { attachmentIds: attachments.map(a => a.id) } : {}),
    ...(documents.length ? { documentIds: documents.map(d => d.id) } : {}),
    ...(forwardedAttachments.length
      ? {
          forwardedAttachments: forwardedAttachments.map(f => ({
            source: f.source, accountId: f.accountId, threadId: f.threadId,
            messageId: f.messageId, attachmentIndex: f.attachmentIndex,
            ...(f.folder ? { folder: f.folder } : {}),
          })),
        }
      : {}),
    to,
    ...(cc.length ? { cc } : {}),
    ...(bcc.length ? { bcc } : {}),
    subject: subject.replace(/[\r\n]/g, ' ').slice(0, 500),
    body,
    ...(initialDraft.providerThreadId ? { providerThreadId: initialDraft.providerThreadId } : {}),
    ...(initialDraft.inReplyTo ? { inReplyTo: initialDraft.inReplyTo } : {}),
  }), [
    attachments, bcc, body, cc, documents, forwardedAttachments, includeSignature,
    initialDraft.inReplyTo, initialDraft.providerThreadId, subject, to,
  ])

  const syncProviderDraft = useCallback(async (
    account: ConnectedMailAccountRecord,
    currentDraftId: string,
    key: string,
  ): Promise<{ id: string; contentFingerprint: string }> => {
    const base = `/api/v1/comms/mail/accounts/${encodeURIComponent(account.source)}/${encodeURIComponent(account.id)}/drafts`
    const payload = buildComposeBody()
    const raw = currentDraftId
      ? await api.request(`${base}/${encodeURIComponent(currentDraftId)}`, 'PATCH', payload)
      : await api.request(base, 'POST', { ...payload, idempotencyKey: key })
    const res = record(raw)
    const nextId = text(res.id)
    const nextFp = text(res.contentFingerprint)
    if (nextId) setDraftId(nextId)
    if (nextFp) setFingerprint(nextFp)
    return { id: nextId || currentDraftId, contentFingerprint: nextFp }
  }, [api, buildComposeBody])

  useEffect(() => {
    if (!activeAccount || activeAccount.source === 'mailbox') return
    if (to.length === 0 || !body.trim()) return
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    autosaveTimer.current = setTimeout(() => {
      setDraftStatus(t('Saving draft…'))
      void syncProviderDraft(activeAccount, draftId, idempotencyKey)
        .then(() => setDraftStatus(t('Draft saved')))
        .catch(() => setDraftStatus(''))
    }, 1500)
    return () => {
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    }
  }, [activeAccount, body, draftId, idempotencyKey, syncProviderDraft, t, to.length])

  const applyFormat = (prefix: string, suffix = '', placeholder = '') => {
    const start = Math.max(0, Math.min(selection.start, body.length))
    const end = Math.max(start, Math.min(selection.end, body.length))
    const selected = body.slice(start, end) || placeholder
    const next = body.slice(0, start) + prefix + selected + suffix + body.slice(end)
    setBody(next)
  }

  const pickFiles = async () => {
    if (attBusy || busy) return
    setAttBusy(true)
    setProblem(undefined)
    try {
      const uploaded = await pickAndUploadComposeFiles(api, true)
      if (uploaded.length) setAttachments(prev => [...prev, ...uploaded])
    } catch (error) {
      setProblem(error)
    } finally {
      setAttBusy(false)
    }
  }

  const send = async () => {
    if (!activeAccount || busy || attBusy) return
    if (to.length === 0 || !body.trim()) return
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    setBusy(true)
    setProblem(undefined)
    const activeKey = idempotencyKey || newMailIdempotencyKey()
    if (activeKey !== idempotencyKey) setIdempotencyKey(activeKey)
    try {
      const sendUrl = `/api/v1/comms/mail/accounts/${encodeURIComponent(activeAccount.source)}`
        + `/${encodeURIComponent(activeAccount.id)}/send`
      let resRaw: unknown
      let finalDraftId = draftId
      let finalFp = fingerprint
      if (activeAccount.source === 'gmail' || activeAccount.source === 'microsoft') {
        const synced = await syncProviderDraft(activeAccount, draftId, activeKey)
        finalDraftId = synced.id
        finalFp = synced.contentFingerprint
        resRaw = await api.request(sendUrl, 'POST', {
          draftId: synced.id,
          expectedFingerprint: synced.contentFingerprint,
          holdMs: 15_000,
        })
      } else {
        resRaw = await api.request(sendUrl, 'POST', {
          ...buildComposeBody(),
          ...(initialDraft.folder ? { folder: initialDraft.folder } : {}),
          idempotencyKey: activeKey,
          holdMs: 15_000,
        })
      }
      const res = record(resRaw)
      const status = text(res.status)
      const actionId = text(res.actionId)
      const sendAfterMs = Date.parse(text(res.sendAfter)) || (Date.now() + 15_000)
      if ((status === 'sending' || status === 'held') && actionId) {
        onSent({
          actionId,
          source: activeAccount.source as ConnectedMailSource,
          accountId: activeAccount.id,
          sendAfterMs,
          snapshot: {
            ...snapshot,
            draftId: finalDraftId || undefined,
            expectedFingerprint: finalFp || undefined,
            idempotencyKey: activeKey,
          },
        }, '')
        onClose()
      } else if (status === 'sent') {
        onSent(null, t('Email sent'))
        onClose()
      } else {
        setProblem(new Error(t('Delivery failed — check Sent mail before resending')))
      }
    } catch (error) {
      setProblem(error)
    } finally {
      setBusy(false)
    }
  }

  const canSendNow = Boolean(activeAccount && to.length > 0 && body.trim() && !busy && !attBusy)

  return (
    <WorkspaceSheet palette={palette} title={t('New email')}
      onClose={() => { if (!busy) onClose() }}
      leading={<ChatButton palette={palette} title={t('Cancel')} disabled={busy} onPress={onClose} />}
      trailing={<ChatButton palette={palette} title={t('Send')} icon="send" emphasis
        disabled={!canSendNow} onPress={() => { void send() }} />}>
      <WorkspaceStatus palette={palette} problem={problem} pending={busy} />
      {sendAccounts.length === 0 ? (
        <WorkspaceText palette={palette} muted>{t('No send-enabled mail account connected')}</WorkspaceText>
      ) : null}

      {activeAccount ? (
        <View style={[styles.fromRow, { borderBottomColor: theme.divider }]}>
          <Text style={[styles.fromLabel, { color: theme.muted }]}>{t('From')}</Text>
          <Pressable accessibilityRole="button" disabled={isReplyLocked || busy || sendAccounts.length <= 1}
            onPress={() => setShowFromPicker(v => !v)} style={styles.fromValueBtn}>
            <Text numberOfLines={1} style={[styles.fromValue, { color: theme.ink }]}>
              {activeAccount.label} ({activeAccount.address})
            </Text>
            {!isReplyLocked && sendAccounts.length > 1 ? (
              <MaterialIcons name="unfold-more" size={18} color={theme.muted} />
            ) : null}
          </Pressable>
        </View>
      ) : null}

      {showFromPicker ? (
        <WorkspaceGroup palette={palette}>
          {sendAccounts.map(acc => {
            const key = `${acc.source}:${acc.id}`
            return <WorkspaceRow key={key} palette={palette} title={acc.label} preview={acc.address}
              selected={key === `${activeAccount?.source}:${activeAccount?.id}`}
              onPress={() => { setAccountKey(key); setDraftId(''); setFingerprint(''); setShowFromPicker(false) }} />
          })}
        </WorkspaceGroup>
      ) : null}

      <AndroidRecipientChips labelText={t('To')} recipients={to} suggestions={suggestions}
        palette={palette} disabled={busy} onChange={setTo} />

      {!showCcBcc ? (
        <Pressable accessibilityRole="button" onPress={() => setShowCcBcc(true)} style={styles.ccToggle}>
          <Text style={[styles.ccToggleText, { color: theme.link }]}>{t('Cc / Bcc')}</Text>
        </Pressable>
      ) : (
        <>
          <AndroidRecipientChips labelText={t('Cc')} recipients={cc} suggestions={suggestions}
            palette={palette} disabled={busy} onChange={setCc} />
          <AndroidRecipientChips labelText={t('Bcc')} recipients={bcc} suggestions={suggestions}
            palette={palette} disabled={busy} onChange={setBcc} />
        </>
      )}

      <WorkspaceInput palette={palette} value={subject} onChangeText={setSubject}
        placeholder={t('Subject')} editable={!busy} />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.formatBar}>
        <ChatButton palette={palette} title={t('Bold')} compact onPress={() => applyFormat('**', '**', 'bold')} />
        <ChatButton palette={palette} title={t('Italic')} compact onPress={() => applyFormat('_', '_', 'italic')} />
        <ChatButton palette={palette} title={t('Bullet list')} compact
          onPress={() => applyFormat('\n- ', '', 'item')} />
        <ChatButton palette={palette} title={t('Numbered list')} compact
          onPress={() => applyFormat('\n1. ', '', 'item')} />
        <ChatButton palette={palette} title={t('Quote')} compact onPress={() => applyFormat('\n> ', '', 'quote')} />
        <ChatButton palette={palette} title={t('Code')} compact onPress={() => applyFormat('`', '`', 'code')} />
        <ChatButton palette={palette} title={t('Link')} compact
          onPress={() => applyFormat('[', '](https://)', 'link')} />
      </ScrollView>

      <TextInput
        multiline
        editable={!busy}
        value={body}
        onChangeText={setBody}
        onSelectionChange={e => setSelection(e.nativeEvent.selection)}
        placeholder={t('Write your email…')}
        placeholderTextColor={theme.muted}
        style={[styles.bodyInput, {
          color: theme.ink, borderColor: theme.divider, backgroundColor: theme.surface,
        }]}
      />

      <View style={styles.sigRow}>
        <WorkspaceText palette={palette}>{t('Include signature')}</WorkspaceText>
        <View style={styles.sigRight}>
          {draftStatus ? <Text style={[styles.draftText, { color: theme.muted }]}>{draftStatus}</Text> : null}
          <Switch value={includeSignature} onValueChange={setIncludeSignature} disabled={busy}
            thumbColor={includeSignature ? theme.accent : theme.muted}
            trackColor={{ true: theme.selection, false: theme.divider }} />
        </View>
      </View>

      <View style={styles.attachBar}>
        <ChatButton palette={palette} title={t('Attach file')} icon="attach-file" compact
          disabled={busy || attBusy} onPress={() => { void pickFiles() }} />
        <ChatButton palette={palette} title={t('Attach from Nessie Documents')} icon="description" compact
          disabled={busy} onPress={() => setShowDocsPicker(true)} />
      </View>

      {attachments.length > 0 || documents.length > 0 || forwardedAttachments.length > 0 ? (
        <View style={workspaceStyles.stack}>
          {attachments.map(file => (
            <View key={file.id} style={[styles.attItem, { backgroundColor: theme.controlSurface }]}>
              <MaterialIcons name="attach-file" size={16} color={theme.accent} />
              <Text numberOfLines={1} style={[styles.attLabel, { color: theme.ink }]}>
                {file.filename}{file.sizeBytes ? ` (${formatByteSize(file.sizeBytes)})` : ''}
              </Text>
              <Pressable accessibilityRole="button"
                onPress={() => setAttachments(prev => prev.filter(f => f.id !== file.id))}>
                <MaterialIcons name="close" size={18} color={theme.muted} />
              </Pressable>
            </View>
          ))}
          {documents.map(doc => (
            <View key={doc.id} style={[styles.attItem, { backgroundColor: theme.controlSurface }]}>
              <MaterialIcons name="description" size={16} color={theme.accent} />
              <Text numberOfLines={1} style={[styles.attLabel, { color: theme.ink }]}>{doc.title}</Text>
              <Pressable accessibilityRole="button"
                onPress={() => setDocuments(prev => prev.filter(d => d.id !== doc.id))}>
                <MaterialIcons name="close" size={18} color={theme.muted} />
              </Pressable>
            </View>
          ))}
          {forwardedAttachments.map(fwd => {
            const key = `${fwd.messageId}:${fwd.attachmentIndex}`
            return (
              <View key={key} style={[styles.attItem, { backgroundColor: theme.controlSurface }]}>
                <MaterialIcons name="forward" size={16} color={theme.muted} />
                <Text numberOfLines={1} style={[styles.attLabel, { color: theme.ink }]}>
                  {fwd.filename || `${t('Forwarded attachments')} #${fwd.attachmentIndex + 1}`}
                </Text>
                <Pressable accessibilityRole="button"
                  onPress={() => setForwardedAttachments(prev =>
                    prev.filter(item => `${item.messageId}:${item.attachmentIndex}` !== key))}>
                  <MaterialIcons name="close" size={18} color={theme.muted} />
                </Pressable>
              </View>
            )
          })}
        </View>
      ) : null}

      {showDocsPicker ? (
        <AndroidDocumentPickerSheet api={api} palette={palette} onClose={() => setShowDocsPicker(false)}
          onAttachDocument={doc => {
            setDocuments(prev => prev.some(d => d.id === doc.id) ? prev : [...prev, doc])
          }}
          onInsertLink={doc => {
            const md = `[${doc.title}](/documents/${encodeURIComponent(doc.spaceId)}/${encodeURIComponent(doc.id)})`
            applyFormat(md)
          }} />
      ) : null}
    </WorkspaceSheet>
  )
}

const styles = StyleSheet.create({
  fromRow: {
    flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8, gap: 8,
  },
  fromLabel: { fontSize: 13, fontWeight: '600', width: 42 },
  fromValueBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  fromValue: { fontSize: 14, fontWeight: '600', flex: 1 },
  ccToggle: { alignSelf: 'flex-start', paddingVertical: 4 },
  ccToggleText: { fontSize: 13, fontWeight: '600' },
  formatBar: { flexDirection: 'row', gap: 4, paddingVertical: 2 },
  bodyInput: {
    minHeight: 160, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, textAlignVertical: 'top',
  },
  sigRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sigRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  draftText: { fontSize: 12 },
  attachBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  attItem: {
    flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10,
    paddingHorizontal: 10, paddingVertical: 8,
  },
  attLabel: { flex: 1, fontSize: 13, fontWeight: '600' },
})
