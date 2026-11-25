import { useEffect, useRef, useState } from 'react'
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import type { ChatSession } from './session'
import { chatText } from './strings'
import { type ChatRecord, record, records, string } from './conversation-model'
import { ChatButton, ChatSheet, type ConversationPalette, InlineChatMarkdown } from './ConversationMedia'
import { newMessageKey } from './ConversationDraft'
import { describeError, waitForChatRetry } from './useTranscript'

export function ThoughtLog({ api, threadId, runId, palette, close }: {
  api: ChatSession; threadId: string; runId: string; palette: ConversationPalette; close: () => void
}) {
  const [log, setLog] = useState<ChatRecord>({})
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const attempt = useRef('')
  const pending = useRef(false)
  const encodedRun = encodeURIComponent(runId)
  const fallback = chatText(palette, 'Try again')

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const observe = async () => {
      while (!signal.aborted) {
        try {
          const result = record(await api.get(`/api/threads/${threadId}/runs/${encodedRun}/thinking`))
          if (signal.aborted) return
          setLog(result)
          if (!['running', 'queued'].includes(string(record(result.run).status))) return
        } catch (cause) {
          if (!signal.aborted) setError(describeError(cause, fallback))
          return
        }
        await waitForChatRetry(signal)
      }
    }
    void observe()
    return () => controller.abort()
  }, [api, encodedRun, fallback, threadId])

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
      await api.request(`/api/runs/${encodedRun}/steer`, 'POST', { content, id })
      setText('')
      attempt.current = ''
    } catch (cause) { setError(describeError(cause, fallback)) }
    finally { pending.current = false; setBusy(false) }
  }

  return <ChatSheet title={chatText(palette, 'Thought process')} palette={palette} close={close}>
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.log}>
      {records(log.entries).map(entry => <View key={string(entry.id)} style={styles.entry}>
        <InlineChatMarkdown text={string(entry.content)} palette={palette} />
      </View>)}
    </ScrollView>
    {error ? <Text accessibilityRole="alert" style={{ color: palette.ink }}>{error}</Text> : null}
    {log.steeringRequesterUserId === api.userId && record(log.run).status === 'running' ? <View style={styles.composer}>
      <TextInput value={text} editable={!busy} style={[styles.input, { color: palette.ink }]}
        accessibilityLabel={chatText(palette, 'Add a thought')} placeholder={chatText(palette, 'Add a thought')}
        placeholderTextColor={palette.muted} onChangeText={next => { setText(next); attempt.current = '' }} />
      <ChatButton palette={palette} label={chatText(palette, 'Send')} onPress={() => { void send() }}
        disabled={busy || !text.trim()} />
    </View> : null}
  </ChatSheet>
}

const styles = StyleSheet.create({
  log: { flexShrink: 1 }, entry: { paddingVertical: 5 }, composer: { flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, minHeight: 44, paddingHorizontal: 7, fontSize: 16 },
})
