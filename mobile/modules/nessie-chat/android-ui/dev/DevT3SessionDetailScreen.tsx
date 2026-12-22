import { useEffect, useRef, useState } from 'react'
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { NessieButton, NessieLoadMore } from '@nessie/mobile-ui'
import { useT3HistoryScroll } from './useT3HistoryScroll'
import { chatText } from '../strings'
import { devText } from './devStrings'
import type { ChatSession } from '../session'
import { colors } from '../WorkspacePrimitives'
import { useDevRead, type DevAction, type Palette } from './DevPrimitives'
import { devMachinePath } from './devRoutes'
import { number, record, records, text, type ChatRecord } from './devModel'

type DrawerKind = 'terminal' | 'branches' | 'folder' | null
type LocalSteer = { id: string; text: string; at: string; notified: string | null }

const threadUrl = (envId: string, threadId: string) =>
  'https://app.t3.codes/threads/' + encodeURIComponent(envId) + '/' + encodeURIComponent(threadId).replaceAll('.', '%2E')

/**
 * Native Android T3 mobile-parity session detail screen with working Terminal,
 * Branches/PRs and Workspace drawers, silent agent-steering notice, message
 * timeline, and floating composer with provider/model selector.
 */
export function AndroidDevT3SessionDetail({
  api,
  palette,
  action,
  executorId,
  threadId,
}: {
  api: ChatSession
  palette: Palette
  action: DevAction
  executorId: string
  threadId: string
}) {
  const theme = colors(palette)
  const detailPath = `/api/v1/executors/${encodeURIComponent(executorId)}/t3-sessions/${encodeURIComponent(threadId)}`
  const read = useDevRead(api, detailPath, () => 5_000, true)
  const [drawer, setDrawer] = useState<DrawerKind>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [selected, setSelected] = useState<{ provider: string; model?: string } | null>(null)
  const [localSteers, setLocalSteers] = useState<LocalSteer[]>([])
  const [olderMessages, setOlderMessages] = useState<ChatRecord[]>([])
  const [pagedCursor, setPagedCursor] = useState<{ cursor: string | null; hasMore: boolean } | null>(null)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [interrupting, setInterrupting] = useState(false)
  const generation = useRef(0)
  const loadingCursor = useRef<string | null>(null)
  const previous = useRef<ChatRecord[]>([])
  const pendingActionRef = useRef<{ text: string; id: string } | null>(null)

  useEffect(() => {
    setDrawer(null)
    setPickerOpen(false)
    setDraft('')
    setSendError(null)
    setSelected(null)
    setLocalSteers([])
    setOlderMessages([])
    setPagedCursor(null)
    setLoadingEarlier(false)
    loadingCursor.current = null
    pendingActionRef.current = null
    previous.current = []
    const activeGeneration = generation.current
    return () => { generation.current = activeGeneration + 1 }
  }, [api, executorId, threadId])

  const data = record(read.value)
  const session = record(data.session)
  const title = text(session.title) || 'T3 Session'
  const projectTitle = text(session.projectTitle)
  const machineLabel = text(data.machineLabel) || 'Computer'
  const branch = text(session.branch)
  const prCount = number(session.pullRequestCount)
  const envId = text(data.environmentId)
  const externalUrl = envId ? threadUrl(envId, threadId) : null
  const launchingAgent = text(record(data.launchingAgent).name) || null
  const canSend = data.canSend === true
  const providers = records(data.providers).map(entry => ({
    provider: text(entry.provider),
    models: Array.isArray(entry.models) ? entry.models.map(item => String(item)).filter(Boolean) : [],
  })).filter(entry => entry.provider)
  const activeProvider = (selected?.provider ?? text(session.provider)) || providers[0]?.provider || ''
  const activeModel = selected !== null ? selected.model : (text(session.model) || providers[0]?.models[0])
  useEffect(() => {
    const detail = record(read.value)
    const current = records(detail.messages)
    const old = previous.current
    const start = old.findIndex(row => row.id === current[0]?.id)
    if (!detail.hasMoreHistory || (old.length && start < 0)) {
      setOlderMessages([])
      setPagedCursor(null)
    } else if (start > 0) {
      setOlderMessages(older => [...older, ...old.slice(0, start)])
    }
    previous.current = current
  }, [read.value])
  const serverMessages = records(data.messages)
  const seenIds = new Set(serverMessages.map((m: ChatRecord) => text(m.id)).filter(Boolean))
  const combinedMessages = [
    ...olderMessages.filter((m: ChatRecord) => !seenIds.has(text(m.id))),
    ...serverMessages,
  ]
  const historyCursor = pagedCursor ? pagedCursor.cursor : (text(data.historyCursor) || null)
  const hasMoreHistory = pagedCursor ? pagedCursor.hasMore : data.hasMoreHistory === true
  const runs = records(data.runs)
  const activeRunId = [...runs].reverse().find(r => ['preparing', 'running', 'starting', 'waiting'].includes(text(r.status)))
  const serverUserTexts = new Set(
    combinedMessages.filter((m: ChatRecord) => text(m.kind) === 'user').map((m: ChatRecord) => text(m.text).trim()),
  )
  const pendingSteers = read.value ? localSteers.filter(item => !serverUserTexts.has(item.text.trim())) : []

  const loadEarlier = async () => {
    if (!hasMoreHistory || !historyCursor || loadingEarlier || loadingCursor.current) return
    loadingCursor.current = historyCursor
    const id = generation.current
    setSendError(null)
    setLoadingEarlier(true)
    try {
      const page = record(await api.request(`${detailPath}/history?cursor=${encodeURIComponent(historyCursor)}`, 'GET'))
      if (id !== generation.current) return
      const pageMessages = records(page.messages)
      setOlderMessages(prev => [...new Map([...pageMessages, ...prev].map(row => [text(row.id), row])).values()])
      setPagedCursor({ cursor: text(page.nextCursor) || null, hasMore: page.hasMoreHistory === true })
    } catch {
      if (id === generation.current) setSendError(devText(palette, 'log.loadError'))
    } finally {
      if (id === generation.current) {
        loadingCursor.current = null
        setLoadingEarlier(false)
      }
    }
  }

  const scroll = useT3HistoryScroll(
    detailPath + '/' + envId, hasMoreHistory ? historyCursor : null, loadingEarlier, loadEarlier,
  )

  const handleInterrupt = async () => {
    if (!canSend || interrupting || !activeRunId) return
    setInterrupting(true)
    try {
      await api.request(
        `${detailPath}/interrupt`,
        'POST',
        { runId: text(activeRunId.id) },
      )
      read.reload()
    } catch (error) {
      setSendError(error instanceof Error ? error.message : devText(palette, 'log.loadError'))
    } finally {
      setInterrupting(false)
    }
  }

  const openExternal = () => {
    if (externalUrl) void Linking.openURL(externalUrl).catch(() => undefined)
  }

  const toggleDrawer = (target: Exclude<DrawerKind, null>) => {
    setPickerOpen(false)
    setDrawer(prev => (prev === target ? null : target))
  }

  const handleSend = async () => {
    const trimmed = draft.trim()
    if (!canSend || !trimmed || sending) return
    setSending(true)
    setSendError(null)
    if (!pendingActionRef.current || pendingActionRef.current.text !== trimmed) {
      pendingActionRef.current = { text: trimmed, id: `${Date.now()}-${Math.random().toString(36).slice(2)}` }
    }
    const clientActionId = pendingActionRef.current.id
    try {
      const result = record(await api.request(`${detailPath}/send`, 'POST', {
        message: trimmed,
        ...selected,
        steer: Boolean(activeRunId),
        ...(activeRunId ? { targetRunId: text(activeRunId.id) } : {}),
        clientActionId,
      }))
      if (result.delivered === true) {
        pendingActionRef.current = null
        const notified = number(result.notifiedAgents) > 0 ? (launchingAgent ?? 'Agent') : null
        setLocalSteers(prev => [...prev, { id: clientActionId, text: trimmed, at: text(result.steeredAt), notified }])
        setDraft('')
        read.reload()
      } else {
        setSendError('Message could not be delivered. Your draft was kept.')
      }
    } catch (error) {
      setSendError(error instanceof Error ? error.message : 'Unable to send message. Your draft was kept.')
    } finally {
      setSending(false)
    }
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.surface }]}>
      <View style={[styles.header, { borderBottomColor: theme.divider }]}>
        <View style={styles.headerText}>
          <Text numberOfLines={1} style={[styles.title, { color: theme.ink }]}>{title}</Text>
          <Text numberOfLines={1} style={[styles.subtitle, { color: theme.muted }]}>
            {[projectTitle, machineLabel].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <View style={[styles.iconPill, { borderColor: theme.divider }]}>
          <Pressable
            onPress={() => toggleDrawer('terminal')}
            accessibilityRole="button"
            accessibilityLabel="Terminal"
            style={[styles.iconBtn, drawer === 'terminal' ? styles.iconBtnActive : null]}
          >
            <Text style={{ color: theme.ink, fontSize: 12, fontWeight: '600' }}>&gt;_</Text>
          </Pressable>
          <Pressable
            onPress={() => toggleDrawer('branches')}
            accessibilityRole="button"
            accessibilityLabel="Branches & Pull Requests"
            style={[styles.iconBtn, drawer === 'branches' ? styles.iconBtnActive : null]}
          >
            <Text style={{ color: theme.ink, fontSize: 12, fontWeight: '600' }}>Git</Text>
          </Pressable>
          <Pressable
            onPress={() => toggleDrawer('folder')}
            accessibilityRole="button"
            accessibilityLabel="Workspace & Files"
            style={[styles.iconBtn, drawer === 'folder' ? styles.iconBtnActive : null]}
          >
            <Text style={{ color: theme.ink, fontSize: 12, fontWeight: '600' }}>Files</Text>
          </Pressable>
        </View>
      </View>

      {drawer ? (
        <View style={[styles.drawer, { borderBottomColor: theme.divider }]}>
          <View style={styles.drawerHeader}>
            <Text style={[styles.drawerTitle, { color: theme.muted }]}>
              {drawer === 'terminal' ? `Terminal · ${machineLabel}`
                : drawer === 'branches' ? 'Branches & Pull Requests'
                  : `Workspace · ${projectTitle || 'Session'}`}
            </Text>
            <Pressable onPress={() => setDrawer(null)}>
              <Text style={{ color: theme.link, fontSize: 12 }}>Close</Text>
            </Pressable>
          </View>
          {drawer === 'terminal' ? (
            <View style={styles.drawerRow}>
              <Text style={{ color: theme.muted, fontSize: 12 }}>Session {threadId.slice(0, 12)}</Text>
              <View style={styles.drawerActions}>
                <Pressable onPress={() => action('navigate', devMachinePath(executorId))}>
                  <Text style={{ color: theme.link, fontSize: 12, fontWeight: '600' }}>Open computer</Text>
                </Pressable>
                {externalUrl ? (
                  <Pressable onPress={openExternal}>
                    <Text style={{ color: theme.link, fontSize: 12, fontWeight: '600' }}>Open in T3</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}
          {drawer === 'branches' ? (
            <View style={styles.drawerRow}>
              <Text style={{ color: theme.ink, fontSize: 12 }}>
                {branch || 'Default branch'}{prCount > 0 ? ` · ${prCount} PR${prCount === 1 ? '' : 's'}` : ''}
              </Text>
              {externalUrl ? (
                <Pressable onPress={openExternal}>
                  <Text style={{ color: theme.link, fontSize: 12, fontWeight: '600' }}>Inspect diff</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {drawer === 'folder' ? (
            <View style={styles.drawerRow}>
              <Text style={{ color: theme.ink, fontSize: 12 }}>{projectTitle || 'Local T3 workspace'}</Text>
              {externalUrl ? (
                <Pressable onPress={openExternal}>
                  <Text style={{ color: theme.link, fontSize: 12, fontWeight: '600' }}>Open files in T3</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {launchingAgent ? (
        <View style={[styles.banner, { borderBottomColor: theme.divider }]}>
          <Text style={{ color: theme.muted, fontSize: 12 }}>
            Managed by {launchingAgent} · Steering updates {launchingAgent}&rsquo;s context silently
            without triggering a reply.
          </Text>
        </View>
      ) : null}

      <ScrollView {...scroll} style={styles.timeline} contentContainerStyle={styles.timelineContent}
        maintainVisibleContentPosition={{ minIndexForVisible: 1 }}>
        {hasMoreHistory && historyCursor ? (
          <NessieLoadMore title={chatText(palette, 'Earlier messages')}
            state={{ status: loadingEarlier ? 'loading' : 'more' }} onPress={() => void loadEarlier()} />
        ) : null}
        {combinedMessages.length === 0 && pendingSteers.length === 0 ? (
          <Text style={{ color: theme.muted, fontSize: 14 }}>
            {canSend
              ? `Connected to ${machineLabel}. Type below to steer this session.`
              : chatText(palette, 'Loading…')}
          </Text>
        ) : null}
        {combinedMessages.map((msg: ChatRecord, idx: number) => (
          <View key={text(msg.id) || String(idx)} style={text(msg.kind) === 'user' ? styles.userRow : styles.assistantRow}>
            <View style={text(msg.kind) === 'user' ? styles.userBubble : null}>
              <Text style={{ color: theme.ink, fontSize: 14, lineHeight: 20 }}>{text(msg.text)}</Text>
            </View>
          </View>
        ))}
        {pendingSteers.map(item => (
          <View key={item.id} style={styles.userRow}>
            <View style={styles.userBubble}>
              <Text style={{ color: theme.ink, fontSize: 14, lineHeight: 20 }}>{item.text}</Text>
            </View>
            <Text style={{ color: theme.muted, fontSize: 11 }}>
              ↪ Steer{item.notified ? ` · ${item.notified} notified` : ''}
            </Text>
          </View>
        ))}
      </ScrollView>

      {sendError ? <Text style={styles.error}>{sendError}</Text> : null}

      {pickerOpen ? (
        <View style={[styles.picker, { borderColor: theme.divider, backgroundColor: theme.surface }]}>
          <Text style={[styles.pickerTitle, { color: theme.muted }]}>AVAILABLE PROVIDERS</Text>
          {(providers.length
            ? providers
            : [{ provider: activeProvider, models: activeModel ? [activeModel] : [] }]
          ).map(opt => {
            const models = opt.models.length ? opt.models : [undefined]
            return models.map(model => {
              const isSelected = opt.provider === activeProvider && model === activeModel
              return (
                <Pressable
                  key={`${opt.provider}:${model ?? 'default'}`}
                  onPress={() => {
                    setSelected({ provider: opt.provider, model })
                    setPickerOpen(false)
                  }}
                  style={styles.pickerRow}
                >
                  <Text style={{ color: theme.ink, fontSize: 13, fontWeight: isSelected ? '700' : '400' }}>
                    {model ? `${opt.provider} · ${model}` : opt.provider}
                  </Text>
                  {isSelected ? <Text style={{ color: '#38bdf8', fontSize: 12 }}>✓</Text> : null}
                </Pressable>
              )
            })
          })}
        </View>
      ) : null}

      <View style={[styles.composer, { borderColor: theme.divider }]}>
        <TextInput
          value={draft}
          onChangeText={val => {
            setSendError(null)
            setDraft(val)
          }}
          editable={canSend}
          multiline
          placeholder={canSend ? 'Ask anything' : chatText(palette, 'Loading…')}
          placeholderTextColor={theme.muted}
          style={[styles.input, { color: theme.ink }]}
        />
        <Pressable
          onPress={() => {
            setDrawer(null)
            setPickerOpen(v => !v)
          }}
          accessibilityRole="button"
          accessibilityLabel="Choose provider"
          style={styles.providerBtn}
        >
          <Text style={{ color: theme.muted, fontSize: 12, fontWeight: '600' }}>
            {activeProvider.slice(0, 3).toUpperCase()} ▾
          </Text>
        </Pressable>
        {canSend && activeRunId && !draft.trim() ? (
          <NessieButton title={chatText(palette, 'Stop')} size="compact"
            disabled={interrupting} onPress={() => void handleInterrupt()} />
        ) : (
          <Pressable
            onPress={() => void handleSend()}
            disabled={!canSend || !draft.trim() || sending}
            accessibilityRole="button"
            accessibilityLabel="Send"
            style={[styles.sendBtn, canSend && draft.trim() && !sending ? styles.sendBtnReady : null]}
          >
            <Text style={{ color: canSend && draft.trim() ? '#09090b' : theme.muted, fontWeight: '700' }}>↑</Text>
          </Pressable>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12, borderBottomWidth: 1, gap: 10 },
  headerText: { flex: 1, minWidth: 0 },
  title: { fontSize: 15, fontWeight: '600' },
  subtitle: { fontSize: 12 },
  iconPill: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 20, paddingHorizontal: 6, paddingVertical: 3, gap: 4 },
  iconBtn: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12 },
  iconBtnActive: { backgroundColor: 'rgba(255,255,255,0.14)' },
  drawer: { paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, gap: 6 },
  drawerHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  drawerTitle: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  drawerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  drawerActions: { flexDirection: 'row', gap: 12 },
  banner: { paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1 },
  timeline: { flex: 1 },
  timelineContent: { padding: 14, gap: 12 },
  userRow: { alignItems: 'flex-end', gap: 4 },
  assistantRow: { alignItems: 'flex-start', gap: 4 },
  userBubble: { maxWidth: '85%', backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 },
  error: { color: '#f87171', fontSize: 12, paddingHorizontal: 14, paddingBottom: 6 },
  picker: { marginHorizontal: 12, marginBottom: 6, borderWidth: 1, borderRadius: 14, padding: 10, gap: 6 },
  pickerTitle: { fontSize: 10, fontWeight: '700' },
  pickerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  composer: { flexDirection: 'row', alignItems: 'center', margin: 10, borderWidth: 1, borderRadius: 24, paddingHorizontal: 12, paddingVertical: 6, gap: 8 },
  input: { flex: 1, fontSize: 15, maxHeight: 96, paddingVertical: 4 },
  providerBtn: { paddingHorizontal: 6, paddingVertical: 4 },
  sendBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.12)' },
  sendBtnReady: { backgroundColor: '#f4f4f5' },
})
