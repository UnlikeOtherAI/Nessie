import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, AppState, Keyboard, PermissionsAndroid, Pressable, ScrollView, StyleSheet, Switch,
  Text, View } from 'react-native'
import type { ChatSession } from './session'
import { chatText } from './strings'
import { label, type ChatRecord, record, string } from './conversation-model'
import { ChatIdentityTile, GuestBadge, personLabel } from './ChatAvatar'
import { chatMedia, type ChatMediaSelection, messagePayload, newMessageKey, readComposerDraft,
  useComposerDraft } from './ConversationDraft'
import { ChatButton, ChatEmojiPicker, ChatSheet, ChatTextInput, type ConversationPalette } from './ConversationMedia'
import { describeError } from './useTranscript'

export function ChatComposer({
  api, draftKey, channel, threadId, rootId, agents, people = [], palette, refresh, focused, report,
}: {
  api: ChatSession; draftKey: string; channel: ChatRecord; threadId: string; rootId?: string;
  agents: readonly ChatRecord[]; people?: readonly ChatRecord[]; palette: ConversationPalette; focused: boolean;
  refresh: () => Promise<unknown>; report: (message: string) => void
}) {
  const [draft, update] = useComposerDraft(api, draftKey)
  const [menu, setMenu] = useState<'files' | 'emoji' | null>(null)
  const [recording, setRecording] = useState(false)
  const startingRecording = useRef(false)
  const [recordOwner] = useState(() => `${api.owner}/${newMessageKey()}`)
  const mounted = useRef(false)
  const focusVersion = useRef(0)
  const disabled = !focused || draft.sending || draft.attachmentBusy
  const mention = /(?:^|\s)@([^\s@]*)$/.exec(draft.text)
  const prefix = mention?.[1].toLocaleLowerCase()
  const mentionOptions = prefix === undefined ? [] : [
    ...agents.flatMap(agent => {
      const id = string(agent.id)
      const name = label(agent)
      return id && name && name.toLocaleLowerCase().includes(prefix)
        ? [{ id, kind: 'agent' as const, name, record: agent }] : []
    }),
    ...people.flatMap(person => {
      if (person.deactivatedAt) return []
      const id = string(person.id)
      const name = personLabel(person)
      return id && name && name.toLocaleLowerCase().includes(prefix)
        ? [{ id, kind: 'person' as const, name, record: person }] : []
    }),
  ].slice(0, 8)
  const roomLabel = label(channel)
  const prompt = rootId ? chatText(palette, 'Reply to thread') : chatText(palette, 'Message #%@', roomLabel)
  const fallback = chatText(palette, 'Try again')
  const accent = palette.contentAccent ?? palette.accent
  const onAccent = palette.contentOnAccent ?? palette.onAccent

  useEffect(() => {
    focusVersion.current++
    if (!focused) { setMenu(null); setRecording(false); return }
    mounted.current = true
    const changes = AppState.addEventListener('change', state => {
      if (state !== 'active') setRecording(false)
    })
    return () => {
      mounted.current = false
      changes.remove()
      void chatMedia?.discardRecording(recordOwner, null).catch(() => undefined)
    }
  }, [focused, recordOwner])

  const send = async () => {
    const current = readComposerDraft(api, draftKey)
    if (current.sending || current.attachmentBusy || (!current.text.trim() && !current.attachments.length)) return
    const key = current.messageKey || newMessageKey()
    if (!key) { report(fallback); return }
    update({ ...current, sending: true, messageKey: key })
    report('')
    try {
      const payload = messagePayload(current, key, rootId)
      await api.request(`/api/v1/messaging/threads/${threadId}/messages`, 'POST', payload)
      update(previous => {
        if (!previous.sending) return previous
        if (previous.messageKey === key) {
          return { ...previous, text: '', alsoSend: false, attachments: [], mentions: {}, messageKey: '', sending: false }
        }
        const attachments = previous.attachments.filter(item => !payload.attachmentIds.includes(string(item.id)))
        return { ...previous, attachments, sending: false }
      })
      if (mounted.current) {
        Keyboard.dismiss()
        await refresh()
      }
    } catch (cause) {
      if (mounted.current) report(describeError(cause, fallback))
    } finally {
      update(previous => previous.sending ? { ...previous, sending: false } : previous)
    }
  }

  const withAttachments = async (operation: () => Promise<void>) => {
    const current = readComposerDraft(api, draftKey)
    if (current.sending || current.attachmentBusy) return
    update({ ...current, attachmentBusy: true })
    report('')
    try { await operation() }
    catch (cause) { if (mounted.current) report(describeError(cause, fallback)) }
    finally { update(previous => previous.attachmentBusy ? { ...previous, attachmentBusy: false } : previous) }
  }

  const upload = async (selection: ChatMediaSelection | null) => {
    if (!selection || !mounted.current) return
    const attachment = record(await api.upload(selection))
    if (!string(attachment.id)) throw new Error(chatText(palette, 'Could not read the selected file.'))
    update(previous => previous.attachmentBusy
      ? { ...previous, attachments: [...previous.attachments, attachment] } : previous)
  }

  const pick = (photos: boolean) => {
    setMenu(null)
    if (!chatMedia) return
    const media = chatMedia
    const version = focusVersion.current
    void withAttachments(async () => {
      const selection = await media.pick(photos).catch(() => {
        throw new Error(chatText(palette, 'Could not read the selected file.'))
      })
      if (version === focusVersion.current) await upload(selection)
    })
  }

  const recordVoice = async () => {
    if (!chatMedia || startingRecording.current || disabled) return
    const media = chatMedia
    if (recording) {
      setRecording(false)
      const version = focusVersion.current
      await withAttachments(async () => {
        const selection = await media.stopRecording(recordOwner)
        if (!selection) return
        try { if (version === focusVersion.current) await upload(selection) }
        finally { await media.discardRecording(recordOwner, selection.uri).catch(() => undefined) }
      })
      return
    }
    startingRecording.current = true
    const version = focusVersion.current
    try {
      const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)
      if (!mounted.current || version !== focusVersion.current || AppState.currentState !== 'active') return
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        report(chatText(palette, 'Microphone access is required to record.'))
        return
      }
      await media.startRecording(recordOwner)
      if (mounted.current && version === focusVersion.current) setRecording(true)
      else await media.discardRecording(recordOwner, null)
    } catch {
      if (mounted.current) report(chatText(palette, 'Recording could not start.'))
    } finally { startingRecording.current = false }
  }

  return <View style={[styles.composer, { borderTopColor: palette.divider, backgroundColor: palette.surface }]}>
    {rootId ? <View style={styles.replyToggle}>
      <Text style={{ color: palette.text, flexShrink: 1 }}>{chatText(palette, 'Also send to #%@', roomLabel)}</Text>
      <Switch value={draft.alsoSend} onValueChange={alsoSend => update(current => ({ ...current, alsoSend }))}
        thumbColor={draft.alsoSend ? onAccent : palette.textMuted}
        trackColor={{ false: palette.controlPressed, true: accent }}
        disabled={disabled || recording} accessibilityLabel={chatText(palette, 'Also send to #%@', roomLabel)} />
    </View> : null}
    {mentionOptions.length ? <ScrollView horizontal keyboardShouldPersistTaps="handled" style={styles.mentions}>
      {mentionOptions.map(option => <Pressable key={`${option.kind}-${option.id}`} accessibilityRole="button"
        accessibilityLabel={'@' + option.name} disabled={disabled || recording}
        onPress={() => {
          update(current => ({
            ...current,
            text: current.text.slice(0, -(prefix!.length + 1)) + '@' + option.name + ' ',
            mentions: { ...current.mentions, [option.id]: option.name },
          }))
        }}
        style={({ pressed }) => [styles.mentionChip, {
          backgroundColor: pressed ? palette.controlPressed : palette.controlSurface,
          opacity: disabled || recording ? 0.5 : 1,
        }]}>
        <ChatIdentityTile api={api} palette={palette} kind={option.kind}
          agent={option.kind === 'agent' ? option.record : undefined}
          person={option.kind === 'person' ? option.record : undefined}
          viewerId={api.userId} label={option.name} size={20}
          shape={option.kind === 'person' ? 'circle' : 'tile'} />
        <Text style={[styles.mentionLabel, { color: palette.text }]}>@{option.name}</Text>
        {option.record.guest === true ? <GuestBadge palette={palette} /> : null}
      </Pressable>)}
    </ScrollView> : null}
    {draft.attachments.map(file => {
      const id = string(file.id)
      return <View key={id} style={styles.attachmentRow}>
        <Text numberOfLines={1} style={{ color: palette.text, flex: 1 }}>{string(file.filename)}</Text>
        <ChatButton palette={palette} icon="close" label={chatText(palette, 'Remove attachment')}
          disabled={disabled || recording} onPress={() => {
            void withAttachments(async () => {
              await api.request(`/api/attachments/${encodeURIComponent(id)}`, 'DELETE')
              update(current => ({
                ...current, attachments: current.attachments.filter(attachment => attachment.id !== id),
              }))
            })
          }} />
      </View>
    })}
    <View style={[styles.row, { backgroundColor: palette.controlSurface }]}>
      <ChatButton palette={palette} icon="add-circle-outline" label={chatText(palette, 'Add to message')}
        onPress={() => setMenu('files')}
        disabled={disabled || recording} />
      <ChatTextInput multiline editable={focused && !draft.sending && !recording} value={draft.text}
        accessibilityLabel={prompt}
        placeholder={prompt} palette={palette} style={styles.input}
        onChangeText={text => update(current => ({ ...current, text }))} />
      {disabled ? <ActivityIndicator color={palette.link} style={styles.progress} />
        : recording || (!draft.text.trim() && !draft.attachments.length) ? (chatMedia ?
          <ChatButton palette={palette} icon={recording ? 'stop-circle' : 'mic-none'} onPress={() => { void recordVoice() }}
            tone={recording ? 'danger' : 'plain'}
            label={chatText(palette, recording ? 'Stop recording' : 'Record voice message')} /> : null)
          : <ChatButton palette={palette} icon="arrow-upward" label={chatText(palette, 'Send message')}
            tone="primary" onPress={() => { void send() }} />}
    </View>
    {focused && menu === 'files' ? <ChatSheet title={chatText(palette, 'Add to message')}
      palette={palette} close={() => setMenu(null)}>
      {chatMedia ? <>
        <ChatButton palette={palette} label={chatText(palette, 'Photos and videos')} onPress={() => pick(true)} />
        <ChatButton palette={palette} label={chatText(palette, 'Choose file')} onPress={() => pick(false)} />
      </> : null}
      <ChatButton palette={palette} label={chatText(palette, 'Emoji')} onPress={() => setMenu('emoji')} />
    </ChatSheet> : null}
    {focused && menu === 'emoji' ? <ChatEmojiPicker palette={palette} close={() => setMenu(null)} choose={glyph => {
      update(current => ({ ...current, text: current.text + glyph }))
      setMenu(null)
    }} /> : null}
  </View>
}

const styles = StyleSheet.create({
  composer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 8, paddingVertical: 4 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, borderRadius: 22, padding: 2 },
  input: { flex: 1, minHeight: 44, maxHeight: 140, paddingHorizontal: 7, paddingVertical: 9, fontSize: 16,
    textAlignVertical: 'center' },
  progress: { minWidth: 44, minHeight: 44 },
  replyToggle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 8, gap: 5 },
  mentions: { maxHeight: 44 },
  mentionChip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 34, paddingHorizontal: 10,
    paddingVertical: 5, borderRadius: 17, marginRight: 6, alignSelf: 'center' },
  mentionLabel: { fontSize: 14, fontWeight: '600' },
  attachmentRow: { flexDirection: 'row', alignItems: 'center', paddingLeft: 8 },
})
