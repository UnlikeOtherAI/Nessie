import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { label, string as text, type ChatRecord } from '../conversation-model'
import type { ChatSession } from '../session'
import { ChatButton, colors, workspaceDivider } from '../WorkspacePrimitives'
import { AndroidMailMessageWebView } from './AndroidMailMessageWebView'
import {
  previewMailAttachment, saveMailAttachmentToDevice, shareMailAttachment,
} from './mailAttachmentBridge'
import { mailText } from './mailStrings'
import {
  extractEmailAddress, formatByteSize, formatMailTimestamp, splitMailSender,
  type ConnectedMailAttachment, type ConnectedMailMessage, type ConnectedMailSource,
} from './mailTypes'

type ConflictItem = { title: string; start: string; end: string }
type RsvpChoice = 'accept' | 'tentative' | 'decline'

function isExternalImpersonation(fromRaw: string | null, people: readonly ChatRecord[]): boolean {
  if (!fromRaw) return false
  const { name, address } = splitMailSender(fromRaw)
  const senderAddr = (address || extractEmailAddress(fromRaw)).toLowerCase()
  if (!name || !senderAddr) return false
  const cleanName = name.toLocaleLowerCase()
  const teammate = people.find(person => label(person).toLocaleLowerCase() === cleanName)
  if (!teammate) return false
  const teammateEmail = text(teammate.email).toLowerCase()
  return Boolean(teammateEmail && teammateEmail !== senderAddr)
}

export function AndroidMailMessageCard({
  api, palette, source, accountId, threadId, folder, message, defaultExpanded, people,
  onSaveToDocs, onSaveAllToDocs, onEditAndResend, onComposeMailto, onNotice,
}: {
  api: ChatSession; palette: Record<string, string>
  source: ConnectedMailSource; accountId: string; threadId: string; folder?: string
  message: ConnectedMailMessage; defaultExpanded: boolean; people: readonly ChatRecord[]
  onSaveToDocs: (messageId: string, attachments: readonly ConnectedMailAttachment[]) => void
  onSaveAllToDocs: (messageId: string, attachments: readonly ConnectedMailAttachment[]) => void
  onEditAndResend: (message: ConnectedMailMessage) => void
  onComposeMailto: (email: string) => void
  onNotice: (text: string) => void
}) {
  const t = (key: string, ...args: Array<string | number>) => mailText(palette, key, ...args)
  const theme = colors(palette)
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [showEnvelope, setShowEnvelope] = useState(false)
  const [busyKey, setBusyKey] = useState('')
  const [cachedUris, setCachedUris] = useState<Record<number, string>>({})
  const [rsvpStatus, setRsvpStatus] = useState(message.calendarInvite?.status ?? 'needs_action')
  const [rsvpBusy, setRsvpBusy] = useState(false)
  const [conflicts, setConflicts] = useState<ConflictItem[]>([])
  const [rsvpError, setRsvpError] = useState('')

  const sender = splitMailSender(message.from ?? '')
  const senderName = sender.name || message.from || '?'
  const externalWarn = isExternalImpersonation(message.from, people)
  const timestamp = formatMailTimestamp(message.receivedAt ?? message.arrivedAt, palette.language)
  const zipPath = message.downloadZipPath ?? (message.attachments.length > 1
    ? `/api/v1/comms/mail/accounts/${encodeURIComponent(source)}/${encodeURIComponent(accountId)}`
      + `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(message.id)}/attachments.zip`
      + (folder ? `?folder=${encodeURIComponent(folder)}` : '')
    : undefined)

  const attachmentPath = (att: ConnectedMailAttachment): string =>
    att.downloadPath
    || `/api/v1/comms/mail/accounts/${encodeURIComponent(source)}/${encodeURIComponent(accountId)}`
      + `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(message.id)}`
      + `/attachments/${att.index}${folder ? `?folder=${encodeURIComponent(folder)}` : ''}`

  const runPreview = async (att: ConnectedMailAttachment) => {
    const key = `preview:${att.index}`
    setBusyKey(key)
    try {
      const cached = await previewMailAttachment(
        api, attachmentPath(att), att.filename, att.contentType, cachedUris[att.index],
      )
      setCachedUris(prev => ({ ...prev, [att.index]: cached.localUri }))
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code) : ''
      onNotice(code === 'ERR_MAIL_ATTACHMENT_NO_VIEWER'
        ? t('No installed app can open this attachment')
        : error instanceof Error ? error.message : t('Try again'))
    } finally {
      setBusyKey('')
    }
  }

  const runSaveDevice = async (att: ConnectedMailAttachment) => {
    const key = `save:${att.index}`
    setBusyKey(key)
    try {
      const saved = await saveMailAttachmentToDevice(
        api, attachmentPath(att), att.filename, att.contentType, cachedUris[att.index],
      )
      if (saved) onNotice(t('Saved to device'))
    } catch (error) {
      onNotice(error instanceof Error ? error.message : t('Try again'))
    } finally {
      setBusyKey('')
    }
  }

  const runShare = async (att: ConnectedMailAttachment) => {
    const key = `share:${att.index}`
    setBusyKey(key)
    try {
      const cached = await shareMailAttachment(
        api, attachmentPath(att), att.filename, att.contentType, cachedUris[att.index],
      )
      setCachedUris(prev => ({ ...prev, [att.index]: cached.localUri }))
    } catch (error) {
      onNotice(error instanceof Error ? error.message : t('Try again'))
    } finally {
      setBusyKey('')
    }
  }

  const runDownloadZip = async () => {
    if (!zipPath) return
    setBusyKey('zip')
    try {
      const saved = await saveMailAttachmentToDevice(api, zipPath, 'attachments.zip', 'application/zip')
      if (saved) onNotice(t('Saved to device'))
    } catch (error) {
      onNotice(error instanceof Error ? error.message : t('Try again'))
    } finally {
      setBusyKey('')
    }
  }

  const sendRsvp = async (response: RsvpChoice) => {
    if (!message.calendarInvite || rsvpBusy) return
    setRsvpBusy(true)
    setRsvpError('')
    try {
      const path = `/api/v1/comms/mail/accounts/${encodeURIComponent(source)}/${encodeURIComponent(accountId)}`
        + `/threads/${encodeURIComponent(threadId)}/calendar-rsvp`
      const res = await api.request(path, 'POST', {
        ...(folder ? { folder } : {}),
        messageId: message.id,
        inviteUid: message.calendarInvite.uid,
        response,
      })
      if (res && typeof res === 'object') {
        const data = res as { status?: string; conflicts?: ConflictItem[] }
        if (data.status === 'accepted' || data.status === 'tentative' || data.status === 'declined') {
          setRsvpStatus(data.status)
        }
        if (Array.isArray(data.conflicts)) setConflicts(data.conflicts)
      }
    } catch (error) {
      setRsvpError(error instanceof Error ? error.message : t('Try again'))
    } finally {
      setRsvpBusy(false)
    }
  }

  return (
    <View style={[styles.card, { borderColor: theme.divider, backgroundColor: theme.surface }]}>
      <Pressable accessibilityRole="button" onPress={() => setExpanded(v => !v)}
        android_ripple={{ color: theme.controlPressed }} style={styles.cardHeader}>
        <View style={[styles.avatar, { backgroundColor: theme.controlSurface }]}>
          <Text style={[styles.avatarText, { color: theme.ink }]}>
            {senderName.slice(0, 1).toUpperCase()}
          </Text>
        </View>
        <View style={styles.headerText}>
          <View style={styles.headerTop}>
            <Text numberOfLines={1} style={[styles.senderName, { color: theme.ink }]}>{senderName}</Text>
            {externalWarn ? (
              <Text style={[styles.externalBadge, { color: theme.warning, borderColor: theme.warning }]}>
                {t('External sender')}
              </Text>
            ) : null}
            <Text style={[styles.time, { color: theme.muted }]}>{timestamp}</Text>
          </View>
          {!expanded ? (
            <Text numberOfLines={1} style={[styles.collapsedSnippet, { color: theme.muted }]}>
              {message.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}
            </Text>
          ) : (
            <Pressable accessibilityRole="button" onPress={() => setShowEnvelope(v => !v)}>
              <Text numberOfLines={1} style={[styles.toSummary, { color: theme.muted }]}>
                {t('To')}: {message.to.join(', ')} · {t(showEnvelope ? 'Hide details' : 'Show details')}
              </Text>
            </Pressable>
          )}
        </View>
        <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={20} color={theme.muted} />
      </Pressable>

      {expanded ? (
        <View style={styles.cardBody}>
          {showEnvelope ? (
            <View style={[styles.envelope, { backgroundColor: theme.controlSurface, borderColor: theme.divider }]}>
              <Text style={[styles.envLine, { color: theme.ink }]}>{t('From')}: {message.from ?? ''}</Text>
              {message.to.length ? (
                <Text style={[styles.envLine, { color: theme.ink }]}>{t('To')}: {message.to.join(', ')}</Text>
              ) : null}
              {message.cc.length ? (
                <Text style={[styles.envLine, { color: theme.ink }]}>{t('Cc')}: {message.cc.join(', ')}</Text>
              ) : null}
              {message.replyTo ? (
                <Text style={[styles.envLine, { color: theme.muted }]}>Reply-To: {message.replyTo}</Text>
              ) : null}
            </View>
          ) : null}

          {message.deliveryReport ? (
            <View style={[styles.alertCard, { borderColor: theme.danger, backgroundColor: theme.controlSurface }]}>
              <View style={styles.alertHead}>
                <MaterialIcons name="error-outline" size={18} color={theme.danger} />
                <Text style={[styles.alertTitle, { color: theme.danger }]}>{t('Delivery failure')}</Text>
              </View>
              {message.deliveryReport.finalRecipient ? (
                <Text style={[styles.alertLine, { color: theme.ink }]}>
                  {message.deliveryReport.finalRecipient} ({message.deliveryReport.status ?? ''})
                </Text>
              ) : null}
              {message.deliveryReport.diagnostic ? (
                <Text style={[styles.alertLine, { color: theme.muted }]}>{message.deliveryReport.diagnostic}</Text>
              ) : null}
              <ChatButton palette={palette} title={t('Edit & Resend')} icon="edit" compact
                onPress={() => onEditAndResend(message)} />
            </View>
          ) : null}

          {message.calendarInvite ? (
            <View style={[styles.inviteCard, { borderColor: theme.divider, backgroundColor: theme.controlSurface }]}>
              <View style={styles.alertHead}>
                <MaterialIcons name="event" size={18} color={theme.accent} />
                <Text style={[styles.inviteTitle, { color: theme.ink }]}>
                  {message.calendarInvite.summary || t('Calendar invitation')}
                </Text>
              </View>
              <Text style={[styles.alertLine, { color: theme.muted }]}>
                {formatMailTimestamp(message.calendarInvite.startsAt, palette.language)}
                {message.calendarInvite.location ? ` · ${message.calendarInvite.location}` : ''}
              </Text>
              {message.calendarInvite.organizer ? (
                <Text style={[styles.alertLine, { color: theme.muted }]}>{message.calendarInvite.organizer}</Text>
              ) : null}
              <View style={styles.rsvpRow}>
                {(['accept', 'tentative', 'decline'] as const).map(choice => {
                  const matched = (choice === 'accept' && rsvpStatus === 'accepted')
                    || (choice === 'tentative' && rsvpStatus === 'tentative')
                    || (choice === 'decline' && rsvpStatus === 'declined')
                  const labelKey = choice === 'accept' ? 'Accept'
                    : choice === 'tentative' ? 'Tentative' : 'Decline'
                  return (
                    <ChatButton key={choice} palette={palette} title={t(labelKey)} compact
                      emphasis={matched} disabled={rsvpBusy} onPress={() => { void sendRsvp(choice) }} />
                  )
                })}
              </View>
              {conflicts.length > 0 ? (
                <View style={styles.conflictBox}>
                  <Text style={[styles.conflictHeading, { color: theme.warning }]}>
                    {t('Schedule conflicts')} ({conflicts.length})
                  </Text>
                  {conflicts.map((c, idx) => (
                    <Text key={idx} style={[styles.alertLine, { color: theme.muted }]}>
                      • {c.title} ({formatMailTimestamp(c.start, palette.language)})
                    </Text>
                  ))}
                </View>
              ) : null}
              {rsvpError ? <Text style={{ color: theme.danger, fontSize: 12 }}>{rsvpError}</Text> : null}
            </View>
          ) : null}

          <AndroidMailMessageWebView body={message.body} bodyFormat={message.bodyFormat}
            blockedRemoteContent={message.blockedRemoteContent} palette={palette}
            onComposeMailto={onComposeMailto} />

          {message.attachments.length > 0 ? (
            <View style={[styles.attSection, workspaceDivider(palette)]}>
              <View style={styles.attHeader}>
                <Text style={[styles.attHeading, { color: theme.muted }]}>
                  {t('Attachments')} ({message.attachments.length})
                </Text>
                <View style={styles.attHeaderActions}>
                  {message.attachments.length > 1 && zipPath ? (
                    <ChatButton palette={palette} title={t('Download All (.zip)')} icon="folder-zip" compact
                      disabled={busyKey === 'zip'} onPress={() => { void runDownloadZip() }} />
                  ) : null}
                  {message.attachments.length > 1 ? (
                    <ChatButton palette={palette} title={t('Save All to Nessie Documents')} icon="description"
                      compact onPress={() => onSaveAllToDocs(message.id, message.attachments)} />
                  ) : null}
                </View>
              </View>
              {message.attachments.map(att => (
                <View key={att.index} style={[styles.attPill, {
                  backgroundColor: theme.controlSurface, borderColor: theme.divider,
                }]}>
                  <Pressable accessibilityRole="button" onPress={() => { void runPreview(att) }}
                    android_ripple={{ color: theme.controlPressed }} style={styles.attMain}>
                    <MaterialIcons name="attach-file" size={18} color={theme.accent} />
                    <View style={styles.attInfo}>
                      <Text numberOfLines={1} style={[styles.attName, { color: theme.ink }]}>{att.filename}</Text>
                      <Text style={[styles.attMeta, { color: theme.muted }]}>
                        {formatByteSize(att.sizeBytes)} · {att.contentType}
                      </Text>
                    </View>
                    {busyKey === `preview:${att.index}`
                      ? <ActivityIndicator size="small" color={theme.accent} /> : null}
                  </Pressable>
                  <View style={styles.attActions}>
                    <ChatButton palette={palette} title={t('Save to device')} icon="file-download" compact
                      disabled={busyKey === `save:${att.index}`} onPress={() => { void runSaveDevice(att) }} />
                    <ChatButton palette={palette} title={t('Save to Nessie Documents')} icon="description" compact
                      onPress={() => onSaveToDocs(message.id, [att])} />
                    <ChatButton palette={palette} title={t('Share')} icon="share" compact
                      disabled={busyKey === `share:${att.index}`} onPress={() => { void runShare(att) }} />
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', marginBottom: 10 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 14, fontWeight: '700' },
  headerText: { flex: 1, minWidth: 0, gap: 2 },
  headerTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  senderName: { fontSize: 15, fontWeight: '700', flexShrink: 1 },
  externalBadge: {
    fontSize: 10, fontWeight: '700', borderWidth: 1, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1,
  },
  time: { marginLeft: 'auto', fontSize: 12, fontVariant: ['tabular-nums'] },
  collapsedSnippet: { fontSize: 13 },
  toSummary: { fontSize: 12 },
  cardBody: { paddingHorizontal: 12, paddingBottom: 12, gap: 10 },
  envelope: { borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, padding: 10, gap: 3 },
  envLine: { fontSize: 12 },
  alertCard: { borderRadius: 10, borderWidth: 1, padding: 10, gap: 6 },
  alertHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  alertTitle: { fontSize: 14, fontWeight: '700' },
  alertLine: { fontSize: 12 },
  inviteCard: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, padding: 10, gap: 6 },
  inviteTitle: { fontSize: 14, fontWeight: '700', flex: 1 },
  rsvpRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  conflictBox: { gap: 2, marginTop: 2 },
  conflictHeading: { fontSize: 12, fontWeight: '700' },
  attSection: { paddingTop: 10, paddingBottom: 4, gap: 8 },
  attHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 },
  attHeading: { fontSize: 12, fontWeight: '700' },
  attHeaderActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  attPill: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, padding: 8, gap: 6 },
  attMain: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  attInfo: { flex: 1, minWidth: 0 },
  attName: { fontSize: 14, fontWeight: '600' },
  attMeta: { fontSize: 11 },
  attActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
})
