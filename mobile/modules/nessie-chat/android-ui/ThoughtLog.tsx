import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native'
import type { ChatSession } from './session'
import { chatText } from './strings'
import { type ChatRecord, record, records, string } from './conversation-model'
import { ChatButton, ChatSheet, ChatTextInput, type ConversationPalette, InlineChatMarkdown } from './ConversationMedia'
import { newMessageKey } from './ConversationDraft'
import { describeError, type ThoughtEntry, waitForChatRetry } from './useTranscript'

type ThoughtBlock = { key: string; kind: string; text: string }

function compareChunkIds(left: string, right: string): number {
  const a = left.trim()
  const b = right.trim()
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const na = a.replace(/^0+/, '') || '0'
    const nb = b.replace(/^0+/, '') || '0'
    if (na.length !== nb.length) return na.length < nb.length ? -1 : 1
    return na < nb ? -1 : na > nb ? 1 : 0
  }
  return a.localeCompare(b)
}

function mergeEntries(base: readonly ThoughtEntry[], incoming: readonly ThoughtEntry[]): ThoughtEntry[] {
  const result: ThoughtEntry[] = []
  const byId = new Map<string, number>()
  const fold = (items: readonly ThoughtEntry[]) => {
    for (const item of items) {
      if (item.id && byId.has(item.id)) {
        const index = byId.get(item.id)!
        if (item.content.trim() || item.kind === 'tool') {
          result[index] = { id: item.id, kind: item.kind || result[index]!.kind, content: item.content }
        }
        continue
      }
      if (item.id) byId.set(item.id, result.length)
      result.push(item)
    }
  }
  fold(base)
  fold(incoming)
  if (result.length > 0 && result.every(item => Boolean(item.id))) {
    result.sort((a, b) => compareChunkIds(a.id, b.id))
  }
  return result
}

function toBlocks(entries: readonly ThoughtEntry[]): ThoughtBlock[] {
  const blocks: ThoughtBlock[] = []
  let buffer = ''
  let key: string | null = null
  const flush = () => {
    if (!key) return
    const trimmed = buffer.trim()
    if (trimmed) blocks.push({ key: `reasoning-${key}`, kind: 'reasoning', text: trimmed })
    buffer = ''
    key = null
  }
  entries.forEach((entry, index) => {
    const id = entry.id || `index-${index}`
    if (entry.kind === 'reasoning') {
      key = key ?? id
      buffer += entry.content
      return
    }
    flush()
    const trimmed = entry.content.trim()
    if (entry.kind === 'message') {
      blocks.push({ key: `message-${id}`, kind: 'message', text: trimmed })
    } else if (trimmed) {
      blocks.push({ key: `${entry.kind}-${id}`, kind: entry.kind, text: trimmed })
    }
  })
  flush()
  return blocks
}

function isNotFound(cause: unknown): boolean {
  if (!cause || typeof cause !== 'object') return false
  const obj = cause as Record<string, unknown>
  if (obj.code === 'HTTP_404' || obj.code === 'RUN_NOT_FOUND' || obj.status === 404) return true
  return typeof obj.message === 'string' && /HTTP_404|RUN_NOT_FOUND|\b404\b|Run not found/i.test(obj.message)
}

export function ThoughtLog({
  api, threadId, runId, seedEntries = [], palette, close,
}: {
  api: ChatSession; threadId: string; runId: string
  seedEntries?: readonly ThoughtEntry[]; palette: ConversationPalette
  close: () => void
}) {
  const [log, setLog] = useState<ChatRecord>({})
  const [loading, setLoading] = useState(true)
  const [withheld, setWithheld] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [retrySerial, setRetrySerial] = useState(0)
  const [busy, setBusy] = useState(false)
  const attempt = useRef('')
  const pending = useRef(false)
  const encodedThread = encodeURIComponent(threadId)
  const encodedRun = encodeURIComponent(runId)
  const fallback = chatText(palette, 'Try again')

  const blocks = useMemo(() => {
    if (!log.run) return []
    const serverEntries: ThoughtEntry[] = records(log.entries).map(entry => ({
      id: string(entry.id),
      kind: string(entry.kind) || 'reasoning',
      content: string(entry.content),
    }))
    return toBlocks(mergeEntries(seedEntries, serverEntries))
  }, [log, seedEntries])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setError('')
    setWithheld(false)
    setLog({})
    setLoading(true)
    const observe = async () => {
      let transientFailures = 0
      while (!signal.aborted) {
        try {
          const result = record(await api.get(`/api/v1/messaging/threads/${encodedThread}/runs/${encodedRun}/thinking`))
          if (signal.aborted) return
          setLog(result)
          setError('')
          setWithheld(false)
          setLoading(false)
          transientFailures = 0
          if (!['running', 'queued'].includes(string(record(result.run).status))) return
        } catch (cause) {
          if (signal.aborted) return
          const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined
          if (isNotFound(cause) || code === 'HTTP_403' || code === 'HTTP_401') {
            setLog({})
            if (!isNotFound(cause) || transientFailures >= 2) {
              setWithheld(true)
              setLoading(false)
              return
            }
          }
          transientFailures += 1
          if (transientFailures < 3) {
            await waitForChatRetry(signal)
            continue
          }
          setLoading(false)
          setError(chatText(palette, 'Could not load the thought process.'))
          return
        }
        await waitForChatRetry(signal)
      }
    }
    void observe()
    return () => controller.abort()
  }, [api, encodedRun, encodedThread, palette, retrySerial])

  const send = async () => {
    const content = text.trim()
    if (!content || pending.current) return
    const id = attempt.current || newMessageKey()
    if (!id) { setError(fallback); return }
    attempt.current = id
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await api.request(`/api/v1/agents/runs/${encodedRun}/steer`, 'POST', { content, id })
      setText('')
      attempt.current = ''
    } catch (cause) { setError(describeError(cause, fallback)) }
    finally { pending.current = false; setBusy(false) }
  }

  const runStatus = string(record(log.run).status)
  return <ChatSheet title={chatText(palette, 'Thought process')} palette={palette} close={close}>
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.log}>
      {blocks.map(block => <View key={block.key} style={styles.entry}>
        <InlineChatMarkdown
          text={block.kind === 'message' && !block.text ? chatText(palette, 'Reading new messages…') : block.text}
          palette={palette} />
      </View>)}
      {!blocks.length && !withheld && !error ? (loading
        ? <ActivityIndicator style={styles.loading} color={palette.link} />
        : <Text style={{ color: palette.textMuted }}>
          {chatText(palette, ['running', 'queued'].includes(runStatus)
            ? 'No thought process recorded yet.' : 'No thought process was recorded.')}
        </Text>) : null}
    </ScrollView>
    {error ? <View style={styles.retryRow}>
      <Text accessibilityRole="alert" style={{ color: palette.danger, flex: 1 }}>{error}</Text>
      <ChatButton palette={palette} label={fallback} onPress={() => {
        setRetrySerial(n => n + 1)
      }} />
    </View> : withheld && !blocks.length ? <View style={styles.retryRow}>
      <Text style={{ color: palette.textMuted, flex: 1 }}>
        {chatText(palette, 'This thought process isn’t available to you.')}
      </Text>
      <ChatButton palette={palette} label={fallback} onPress={() => {
        setRetrySerial(n => n + 1)
      }} />
    </View> : null}
    {log.steeringRequesterUserId === api.userId && runStatus === 'running' ? <View style={styles.composer}>
      <ChatTextInput value={text} editable={!busy} palette={palette}
        style={[styles.input, { backgroundColor: palette.controlSurface }]}
        accessibilityLabel={chatText(palette, 'Add a thought')} placeholder={chatText(palette, 'Add a thought')}
        onChangeText={next => { setText(next); attempt.current = '' }} />
      <ChatButton palette={palette} label={chatText(palette, 'Send')} onPress={() => { void send() }}
        disabled={busy || !text.trim()} tone="primary" />
    </View> : null}
  </ChatSheet>
}

const styles = StyleSheet.create({
  log: { flexShrink: 1 }, entry: { paddingVertical: 5 }, loading: { minHeight: 44 },
  retryRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  composer: { flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, minHeight: 44, paddingHorizontal: 7, fontSize: 16, borderRadius: 8 },
})
