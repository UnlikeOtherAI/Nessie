import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { BackHandler, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { records, type ChatRecord } from '../conversation-model'
import type { ChatSession } from '../session'
import {
  ChatButton, colors, WorkspaceGroup, WorkspaceIconButton, WorkspaceSheet, WorkspaceStatus,
} from '../WorkspacePrimitives'
import {
  AndroidAskAgentSheet, AndroidCreateTicketSheet, AndroidSendToFinanceSheet, AndroidShareChannelSheet,
  type FinanceAttachmentChoice,
} from './AndroidBridgeSheets'
import { AndroidMailMessageCard } from './AndroidMailMessageCard'
import { AndroidSaveToDocsSheet } from './AndroidSaveToDocsSheet'
import { mailText } from './mailStrings'
import {
  parseMailConversation, type ComposeMode, type ConnectedMailAttachment, type ConnectedMailConversation,
  type ConnectedMailMessage, type ConnectedMailOrganiseAction, type ConnectedMailScope, type ConnectedMailSource,
} from './mailTypes'

type ActiveSheet =
  | { kind: 'more' }
  | { kind: 'docs'; messageId: string; attachments: readonly ConnectedMailAttachment[] }
  | { kind: 'ticket' }
  | { kind: 'finance' }
  | { kind: 'channel' }
  | { kind: 'agent' }

export function AndroidMailThreadScreen({
  api, palette, source, accountId, accountLabel, accountScope, threadId, folder,
  flagged, showBack, dockClearance = 0, onBack, onCompose, onOrganise, onMove, onNavigate,
}: {
  api: ChatSession; palette: Record<string, string>
  source: ConnectedMailSource; accountId: string; accountLabel: string; accountScope: ConnectedMailScope
  threadId: string; folder?: string; flagged?: boolean; showBack: boolean; dockClearance?: number
  onBack?: () => void
  onCompose: (
    mode: ComposeMode,
    conversation: ConnectedMailConversation,
    focusMessage?: ConnectedMailMessage,
    overrideTo?: string,
  ) => void
  onOrganise: (action: ConnectedMailOrganiseAction) => void
  onMove: () => void
  onNavigate: (path: string) => void
}) {
  const t = useCallback((key: string) => mailText(palette, key), [palette])
  const theme = colors(palette)
  const [conversation, setConversation] = useState<ConnectedMailConversation | null>(null)
  const [people, setPeople] = useState<ChatRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [problem, setProblem] = useState<unknown>()
  const [notice, setNotice] = useState('')
  const [sheet, setSheet] = useState<ActiveSheet | null>(null)

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true)
    else setLoading(true)
    setProblem(undefined)
    try {
      const qs = folder ? `?folder=${encodeURIComponent(folder)}` : ''
      const base = `/api/v1/comms/mail/accounts/${encodeURIComponent(source)}/${encodeURIComponent(accountId)}`
        + `/threads/${encodeURIComponent(threadId)}`
      const [convRaw, usersRaw] = await Promise.all([
        api.get(`${base}${qs}`),
        api.get('/api/v1/identity/users').catch(() => []),
      ])
      const parsed = parseMailConversation(convRaw)
      setConversation(parsed)
      setPeople(records(usersRaw))
      const msgIds = [...new Set(parsed.messages.map(m => m.id).filter(Boolean))]
      if (msgIds.length > 0) {
        void api.request(`${base}/read`, 'POST', {
          ...(folder ? { folder } : {}),
          messageIds: msgIds,
        }).catch(() => undefined)
      }
    } catch (error) {
      setProblem(error)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [accountId, api, folder, source, threadId])

  useEffect(() => {
    void load(false)
  }, [load])

  useEffect(() => {
    if (!sheet) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setSheet(null)
      return true
    })
    return () => sub.remove()
  }, [sheet])

  const allAttachments = useMemo<FinanceAttachmentChoice[]>(() => {
    if (!conversation) return []
    return conversation.messages.flatMap(msg =>
      msg.attachments.map(att => ({ ...att, messageId: msg.id })),
    )
  }, [conversation])

  const latest = conversation?.messages.at(-1)
  const subject = latest?.subject || conversation?.messages[0]?.subject || t('No subject')
  const latestSnippet = latest?.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

  return (
    <View style={[styles.fill, { backgroundColor: theme.surface }]}>
      <View style={[styles.topBar, { backgroundColor: theme.rail }]}>
        {showBack && onBack ? (
          <WorkspaceIconButton palette={palette} rail name="arrow-back" title={t('Back')} onPress={onBack} />
        ) : <View style={styles.spacer} />}
        <View style={styles.topActions}>
          <WorkspaceIconButton palette={palette} rail name="archive" title={t('Archive')}
            onPress={() => onOrganise('archive')} />
          <WorkspaceIconButton palette={palette} rail name="delete-outline" title={t('Trash')}
            onPress={() => onOrganise('trash')} />
          <WorkspaceIconButton palette={palette} rail name={flagged ? 'flag' : 'outlined-flag'}
            title={t(flagged ? 'Unflag' : 'Flag')} onPress={() => onOrganise(flagged ? 'unflag' : 'flag')} />
          <WorkspaceIconButton palette={palette} rail name="drive-file-move" title={t('Move to folder')}
            onPress={onMove} />
          <WorkspaceIconButton palette={palette} rail name="mark-email-unread" title={t('Mark unread')}
            onPress={() => onOrganise('mark_unread')} />
        </View>
      </View>

      {notice ? (
        <View style={[styles.noticeBar, { backgroundColor: theme.selection }]}>
          <Text style={[styles.noticeText, { color: theme.ink }]}>{notice}</Text>
          <WorkspaceIconButton palette={palette} name="close" title={t('Dismiss')} onPress={() => setNotice('')} />
        </View>
      ) : null}

      <ScrollView style={styles.fill} contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void load(true) }} />}>
        <WorkspaceStatus palette={palette} problem={problem} pending={loading && !conversation}
          retry={problem ? () => { void load(false) } : undefined} />

        {conversation ? (
          <>
            <View style={styles.subjectBlock}>
              <Text selectable style={[styles.subject, { color: theme.ink }]}>{subject}</Text>
              <View style={styles.chipRow}>
                {folder ? (
                  <Text style={[styles.chip, { backgroundColor: theme.controlSurface, color: theme.muted }]}>
                    {folder}
                  </Text>
                ) : null}
                {accountScope === 'personal' ? (
                  <View style={[styles.scopeChip, { backgroundColor: theme.controlSurface }]}>
                    <MaterialIcons name="lock-outline" size={13} color={theme.muted} />
                    <Text style={[styles.chipText, { color: theme.muted }]}>{t('Only you')}</Text>
                  </View>
                ) : null}
              </View>
              {conversation.earlierMessagesMayExist ? (
                <Text style={[styles.earlierNote, { color: theme.muted }]}>
                  {t('Earlier messages may exist in this thread')}
                </Text>
              ) : null}
            </View>

            {conversation.messages.map((message, index) => (
              <AndroidMailMessageCard
                key={message.id}
                api={api}
                palette={palette}
                source={source}
                accountId={accountId}
                threadId={threadId}
                folder={folder}
                message={message}
                defaultExpanded={index === conversation.messages.length - 1}
                people={people}
                onSaveToDocs={(msgId, atts) => setSheet({ kind: 'docs', messageId: msgId, attachments: atts })}
                onSaveAllToDocs={(msgId, atts) => setSheet({ kind: 'docs', messageId: msgId, attachments: atts })}
                onEditAndResend={msg => onCompose('new', conversation, msg)}
                onComposeMailto={email => onCompose('new', conversation, undefined, email)}
                onNotice={setNotice}
              />
            ))}
          </>
        ) : null}
      </ScrollView>

      {conversation ? (
        <View style={[styles.bottomBar, {
          backgroundColor: theme.surface, borderTopColor: theme.divider, paddingBottom: dockClearance + 6,
        }]}>
          <ChatButton palette={palette} title={t('Reply')} icon="reply" compact
            onPress={() => onCompose('reply', conversation, latest)} />
          <ChatButton palette={palette} title={t('Reply All')} icon="reply-all" compact
            onPress={() => onCompose('replyAll', conversation, latest)} />
          <ChatButton palette={palette} title={t('Forward')} icon="forward" compact
            onPress={() => onCompose('forward', conversation, latest)} />
          <ChatButton palette={palette} title={t('Ask Agent')} icon="auto-awesome" compact
            onPress={() => setSheet({ kind: 'agent' })} />
          <WorkspaceIconButton palette={palette} name="more-horiz" title={t('More actions')}
            onPress={() => setSheet({ kind: 'more' })} />
        </View>
      ) : null}

      {sheet?.kind === 'more' ? (
        <WorkspaceSheet palette={palette} title={t('More actions')} onClose={() => setSheet(null)}>
          <WorkspaceGroup palette={palette}>
            <ChatButton palette={palette} title={t('Create Project Ticket')} icon="checklist" row
              onPress={() => setSheet({ kind: 'ticket' })} />
            {allAttachments.length > 0 ? (
              <ChatButton palette={palette} title={t('Send to Finance')} icon="account-balance" row
                onPress={() => setSheet({ kind: 'finance' })} />
            ) : null}
            <ChatButton palette={palette} title={t('Share in Channel')} icon="share" row
              onPress={() => setSheet({ kind: 'channel' })} />
            <ChatButton palette={palette} title={t('Ask Agent')} icon="auto-awesome" row
              onPress={() => setSheet({ kind: 'agent' })} />
            <ChatButton palette={palette} title={t('Move to folder')} icon="drive-file-move" row
              onPress={() => { setSheet(null); onMove() }} />
            <ChatButton palette={palette} title={t('Mark unread')} icon="mark-email-unread" row
              onPress={() => { setSheet(null); onOrganise('mark_unread') }} />
          </WorkspaceGroup>
        </WorkspaceSheet>
      ) : null}

      {sheet?.kind === 'docs' ? (
        <AndroidSaveToDocsSheet
          api={api} palette={palette} source={source} accountId={accountId} threadId={threadId}
          messageId={sheet.messageId} folder={folder} accountScope={accountScope}
          attachments={sheet.attachments} onClose={() => setSheet(null)} onSaved={setNotice} />
      ) : null}

      {sheet?.kind === 'ticket' ? (
        <AndroidCreateTicketSheet
          api={api} palette={palette} source={source} accountId={accountId} threadId={threadId}
          folder={folder} accountScope={accountScope} defaultTitle={subject}
          hasAttachments={allAttachments.length > 0}
          onClose={() => setSheet(null)} onDone={setNotice} />
      ) : null}

      {sheet?.kind === 'finance' ? (
        <AndroidSendToFinanceSheet
          api={api} palette={palette} source={source} accountId={accountId} threadId={threadId}
          folder={folder} accountScope={accountScope} attachments={allAttachments}
          onClose={() => setSheet(null)} onNavigate={onNavigate} onDone={setNotice} />
      ) : null}

      {sheet?.kind === 'channel' ? (
        <AndroidShareChannelSheet
          api={api} palette={palette} source={source} accountId={accountId} threadId={threadId}
          folder={folder} accountScope={accountScope}
          onClose={() => setSheet(null)} onNavigate={onNavigate} onDone={setNotice} />
      ) : null}

      {sheet?.kind === 'agent' ? (
        <AndroidAskAgentSheet
          api={api} palette={palette} source={source} accountId={accountId} accountLabel={accountLabel}
          accountScope={accountScope} threadId={threadId} folder={folder} subject={subject}
          latestSnippet={latestSnippet} onClose={() => setSheet(null)} onNavigate={onNavigate} />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  topBar: { flexDirection: 'row', alignItems: 'center', minHeight: 54, paddingHorizontal: 6 },
  spacer: { width: 44 },
  topActions: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' },
  noticeBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 14, paddingVertical: 4,
  },
  noticeText: { flex: 1, fontSize: 13, fontWeight: '600' },
  scrollContent: { padding: 12 },
  subjectBlock: { gap: 6, marginBottom: 12 },
  subject: { fontSize: 20, fontWeight: '700', lineHeight: 26 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    fontSize: 12, fontWeight: '600', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden',
  },
  scopeChip: {
    flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3,
  },
  chipText: { fontSize: 12, fontWeight: '600' },
  earlierNote: { fontSize: 12, fontStyle: 'italic' },
  bottomBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around',
    borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 6, paddingHorizontal: 6,
  },
})
