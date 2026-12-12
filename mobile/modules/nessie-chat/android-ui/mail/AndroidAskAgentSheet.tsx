import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useCallback, useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { AndroidConversation } from '../Conversation'
import {
  label, record, records, roomThreadPath, string as text, type ChatRecord,
} from '../conversation-model'
import { byId, urlId } from '../workspace-data'
import { ChatForeground } from '../foreground'
import type { ChatSession } from '../session'
import {
  ChatButton, colors, WorkspaceGroup, WorkspaceInput, WorkspaceRow, WorkspaceSheet, WorkspaceStatus, WorkspaceText,
  workspaceStyles,
} from '../WorkspacePrimitives'
import { newMailIdempotencyKey } from './mailAttachmentBridge'
import { buildMailThreadPath } from './mailRoutes'
import { mailText } from './mailStrings'
import type { ConnectedMailScope, ConnectedMailSource } from './mailTypes'

const STARTER_CHIPS = [
  'Summarize thread',
  'Draft a reply',
  'Create ticket',
  'Save attachments to Docs',
] as const

export function AndroidAskAgentSheet({
  api, palette, source, accountId, accountLabel, accountScope, threadId, folder, subject, latestSnippet,
  onClose, onNavigate,
}: {
  api: ChatSession; palette: Record<string, string>
  source: ConnectedMailSource; accountId: string; accountLabel: string; accountScope: ConnectedMailScope
  threadId: string; folder?: string; subject: string; latestSnippet?: string
  onClose: () => void; onNavigate: (path: string) => void
}) {
  const t = useCallback((key: string) => mailText(palette, key), [palette])
  const theme = colors(palette)
  const [agents, setAgents] = useState<ChatRecord[]>([])
  const [people, setPeople] = useState<ChatRecord[]>([])
  const [channels, setChannels] = useState<ChatRecord[]>([])
  const [assistantChannelId, setAssistantChannelId] = useState('')
  const [selectedAgentId, setSelectedAgentId] = useState('')
  const [prompt, setPrompt] = useState('')
  const [loading, setLoading] = useState(true)
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<unknown>()
  const [activeConv, setActiveConv] = useState<{ channelId: string; threadId: string } | null>(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    Promise.allSettled([
      api.get('/api/v1/messaging/personal-assistant'),
      api.get('/api/v1/agents'),
      api.get('/api/v1/messaging/channels'),
      api.get('/api/v1/identity/users'),
    ]).then(([paRes, agRes, chRes, usrRes]) => {
      if (!alive) return
      const pa = paRes.status === 'fulfilled' ? record(paRes.value) : {}
      const paAgent = record(pa.agent)
      const paChannel = record(pa.channel)
      const list = agRes.status === 'fulfilled' ? records(agRes.value) : []
      const merged = byId(paAgent) && !list.some(a => byId(a) === byId(paAgent)) ? [paAgent, ...list] : list
      setAgents(merged)
      if (merged.length > 0) setSelectedAgentId(byId(paAgent) || byId(merged[0]!))
      if (byId(paChannel)) setAssistantChannelId(byId(paChannel))
      if (chRes.status === 'fulfilled') setChannels(records(chRes.value))
      if (usrRes.status === 'fulfilled') setPeople(records(usrRes.value))
      setLoading(false)
    }).catch(err => {
      if (alive) { setProblem(err); setLoading(false) }
    })
    return () => { alive = false }
  }, [api])

  const startConversation = async (instruction: string) => {
    const clean = instruction.trim()
    if (!clean || !selectedAgentId || starting) return
    setStarting(true)
    setProblem(undefined)
    try {
      const reviewPath = buildMailThreadPath(source, accountId, threadId, folder)
      const selectedAgent = agents.find(a => byId(a) === selectedAgentId)
      const agentChannels = Array.isArray(selectedAgent?.channelIds)
        ? selectedAgent.channelIds.map(text).filter(Boolean) : []
      const targetChannelId = agentChannels[0] || (selectedAgentId === agents[0]?.id ? assistantChannelId : '')
      const fullMessage = [
        clean,
        '',
        `Context (${accountLabel}, ${source}, ${accountScope}):`,
        `Subject: ${subject || t('No subject')}`,
        latestSnippet ? `Preview: ${latestSnippet.slice(0, 280)}` : '',
        `Thread: ${reviewPath}`,
      ].filter(Boolean).join('\n')
      const res = record(await api.request(`/api/v1/agents/${encodeURIComponent(selectedAgentId)}/conversations`, 'POST', {
        ...(targetChannelId ? { channelId: targetChannelId } : {}),
        message: fullMessage,
        clientMessageId: newMailIdempotencyKey(),
      }))
      const conv = record(res.conversation)
      const convId = byId(conv)
      const chId = text(conv.channelId) || targetChannelId
      if (!convId || !chId) {
        onClose()
        return
      }
      setActiveConv({ channelId: chId, threadId: convId })
    } catch (error) {
      setProblem(error)
    } finally {
      setStarting(false)
    }
  }

  const activeChannel = activeConv
    ? channels.find(c => byId(c) === activeConv.channelId) ?? { id: activeConv.channelId, label: t('Ask Agent') }
    : undefined

  return (
    <WorkspaceSheet
      palette={palette}
      title={t('Ask Agent')}
      onClose={onClose}
      trailing={activeConv ? (
        <ChatButton palette={palette} title={t('Open in Channels')} compact onPress={() => {
          onClose()
          onNavigate(roomThreadPath(urlId(activeConv.channelId), urlId(activeConv.threadId)))
        }} />
      ) : undefined}
    >
      <View style={[styles.contextCard, { backgroundColor: theme.controlSurface, borderColor: theme.divider }]}>
        <View style={styles.contextTop}>
          <MaterialIcons name="mail-outline" size={16} color={theme.accent} />
          <Text style={[styles.contextLabel, { color: theme.muted }]}>{t('Active email context')}</Text>
          {accountScope === 'personal' ? (
            <View style={[styles.scopeBadge, { borderColor: theme.divider }]}>
              <MaterialIcons name="lock-outline" size={12} color={theme.muted} />
              <Text style={[styles.scopeText, { color: theme.muted }]}>{t('Only you')}</Text>
            </View>
          ) : null}
        </View>
        <Text numberOfLines={1} style={[styles.contextTitle, { color: theme.ink }]}>{subject || t('No subject')}</Text>
        <Text numberOfLines={1} style={[styles.contextMeta, { color: theme.muted }]}>{accountLabel}</Text>
      </View>

      <WorkspaceStatus palette={palette} problem={problem} pending={loading || starting} />

      {activeConv && activeChannel ? (
        <View style={[styles.convWrap, { borderColor: theme.divider }]}>
          <ChatForeground.Provider value={true}>
            <AndroidConversation api={api} channel={activeChannel} threadId={activeConv.threadId}
              palette={palette} action={(id, value) => {
                if (id === 'navigate' && value) { onClose(); onNavigate(value) }
              }} agents={agents} people={people} inline />
          </ChatForeground.Provider>
        </View>
      ) : (
        <>
          <View style={workspaceStyles.stack}>
            <WorkspaceText palette={palette} heading muted>{t('Agents')}</WorkspaceText>
            {!loading && agents.length === 0 ? (
              <WorkspaceText palette={palette} muted>{t('No agents available')}</WorkspaceText>
            ) : (
              <WorkspaceGroup palette={palette}>
                {agents.slice(0, 8).map(agent => {
                  const id = byId(agent)
                  return (
                    <WorkspaceRow key={id} palette={palette} title={label(agent)}
                      selected={id === selectedAgentId} onPress={() => setSelectedAgentId(id)} />
                  )
                })}
              </WorkspaceGroup>
            )}
          </View>

          <View style={styles.chipsWrap}>
            {STARTER_CHIPS.map(chip => (
              <Pressable key={chip} accessibilityRole="button" disabled={starting || !selectedAgentId}
                onPress={() => { void startConversation(t(chip)) }}
                android_ripple={{ color: theme.controlPressed }}
                style={[styles.starterChip, { backgroundColor: theme.controlSurface, borderColor: theme.divider }]}>
                <MaterialIcons name="auto-awesome" size={15} color={theme.accent} />
                <Text style={[styles.starterText, { color: theme.ink }]}>{t(chip)}</Text>
              </Pressable>
            ))}
          </View>

          <View style={workspaceStyles.stack}>
            <WorkspaceInput palette={palette} multiline value={prompt} onChangeText={setPrompt}
              placeholder={t('Ask about this email…')} editable={!starting} />
            <ChatButton palette={palette} title={t('Send')} icon="send" emphasis
              disabled={starting || !selectedAgentId || !prompt.trim()}
              onPress={() => { void startConversation(prompt) }} />
          </View>
        </>
      )}
    </WorkspaceSheet>
  )
}

const styles = StyleSheet.create({
  contextCard: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 12, gap: 4 },
  contextTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  contextLabel: { fontSize: 12, fontWeight: '600', flex: 1 },
  scopeBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: 100, paddingHorizontal: 7, paddingVertical: 2,
  },
  scopeText: { fontSize: 11, fontWeight: '600' },
  contextTitle: { fontSize: 15, fontWeight: '700' },
  contextMeta: { fontSize: 12 },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  starterChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    borderRadius: 100, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8,
  },
  starterText: { fontSize: 13, fontWeight: '600' },
  convWrap: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 8 },
})
