import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, Image, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput,
  View, type TextInputProps } from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import emojiCatalog from '../ios/Emoji.json'
import { type ChatRecord, records, string } from './conversation-model'
import { chatMedia } from './ConversationDraft'
import { useChatForeground } from './foreground'
import { type InlineMentionScanner, type InlineToken, parseInlineMarkdown } from './inline-markdown'
import type { ChatSession } from './session'
import { chatText } from './strings'
import { describeError } from './useTranscript'

export type ConversationPalette = Readonly<Record<string, string>>

export function InlineChatMarkdown({ text, palette, scanMention, onMention }: {
  text: string; palette: ConversationPalette; scanMention?: InlineMentionScanner; onMention?: (userId: string) => void
}) {
  const draw = (token: InlineToken, key: number): ReactNode => {
    switch (token.kind) {
      case 'text': return token.value
      case 'code': return <Text key={key} style={styles.code}>{token.value}</Text>
      case 'strong': return <Text key={key} style={styles.bold}>{token.children.map(draw)}</Text>
      case 'emphasis': return <Text key={key} style={styles.italic}>{token.children.map(draw)}</Text>
      case 'mention': return <Text key={key} accessibilityRole="link"
        style={[styles.mention, { color: palette.text, backgroundColor: palette.controlSurface }]}
        onPress={() => onMention?.(token.userId)}>{token.value}</Text>
      case 'link': return <Text key={key} accessibilityRole="link"
        style={{ color: palette.link, textDecorationLine: 'underline' }}
        onPress={() => { void Linking.openURL(token.href).catch(() => undefined) }}>{token.children.map(draw)}</Text>
    }
  }
  return <Text selectable style={[styles.messageText, { color: palette.text }]}>
    {parseInlineMarkdown(text, scanMention).map(draw)}
  </Text>
}

export function ChatSheet({ title, palette, close, closeLabel, busy, children }: {
  title: string; palette: ConversationPalette; close: () => void; closeLabel?: string;
  busy?: boolean; children: ReactNode
}) {
  const dismiss = () => { if (!busy) close() }
  return <Modal animationType="fade" onRequestClose={dismiss} transparent statusBarTranslucent>
    <View style={[styles.backdrop, { backgroundColor: palette.scrim }]}>
      <Pressable accessible={false} onPress={dismiss} style={StyleSheet.absoluteFill} />
      <View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: palette.surface }]}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[styles.heading, { color: palette.text }]}>{title}</Text>
          <ChatButton palette={palette} label={closeLabel ?? chatText(palette, 'Done')} onPress={dismiss} disabled={busy} />
        </View>
        {children}
      </View>
    </View>
  </Modal>
}

export function ChatButton({ palette, label, accessibilityLabel, onPress, disabled, icon, tone = 'plain' }: {
  palette: ConversationPalette; label: string; accessibilityLabel?: string; onPress: () => void;
  disabled?: boolean; icon?: keyof typeof MaterialIcons.glyphMap; tone?: 'plain' | 'primary' | 'danger' | 'chip'
}) {
  const primary = tone === 'primary'
  const accent = palette.contentAccent ?? palette.accent
  const onAccent = palette.contentOnAccent ?? palette.onAccent
  const color = primary ? onAccent : tone === 'danger' ? palette.danger : palette.text
  const resting = tone === 'chip' ? palette.controlSurface : undefined
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}
    accessibilityState={{ disabled }}
    disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, icon ? styles.iconButton : undefined, {
      backgroundColor: primary ? accent : pressed ? palette.controlPressed : resting,
      opacity: disabled ? .5 : 1,
      transform: [{ scale: primary && pressed ? 0.96 : 1 }],
    }]}>
    {icon ? <MaterialIcons name={icon} size={23} color={color} />
      : <Text style={[styles.buttonText, { color }]}>{label}</Text>}
  </Pressable>
}

export function ChatTextInput({ palette, style, ...props }: TextInputProps & { palette: ConversationPalette }) {
  return <TextInput {...props} cursorColor={palette.link} selectionColor={palette.contentSelection ?? palette.selection}
    underlineColorAndroid="transparent" placeholderTextColor={palette.textMuted}
    style={[style, { color: palette.text }]} />
}

export function ChatAttachment({ api, file, palette, onOpenInWeb }: {
  api: ChatSession; file: ChatRecord; palette: ConversationPalette; onOpenInWeb?: () => void
}) {
  const focused = useChatForeground()
  const id = string(file.id)
  const fileName = string(file.filename) || chatText(palette, 'Files')
  const mimeType = string(file.mime)
  const path = '/api/attachments/' + encodeURIComponent(id)
  const [thumbnail, setThumbnail] = useState('')
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const openBusy = useRef(false)
  const focusVersion = useRef(0)
  const mayPreview = mimeType.startsWith('image/') || file.hasThumbnail === true

  useEffect(() => {
    if (!focused || !id || !mayPreview) return
    let current = true
    void api.download(`${path}/thumbnail`, 'thumbnail.png', 'image/png', 'preview')
      .then(uri => { if (current) setThumbnail(uri) }).catch(() => undefined)
    return () => { current = false }
  }, [api, focused, id, mayPreview, path])
  useEffect(() => {
    focusVersion.current++
    if (!focused) setPreview('')
  }, [focused])

  const fallback = () => onOpenInWeb ? onOpenInWeb() : setError(chatText(palette, 'Try again'))
  const open = async (share: boolean) => {
    if (!focused || !id || openBusy.current) return
    openBusy.current = true
    setBusy(true)
    setError('')
    const image = mimeType.startsWith('image/')
    const version = focusVersion.current
    try {
      const uri = await api.download(path, fileName, mimeType || undefined, share ? 'open' : 'preview')
      if (share || version !== focusVersion.current) return
      if (image) { setPreview(uri); return }
      const opened = await chatMedia?.openPreview(uri, mimeType).catch(() => false)
      if (!opened && version === focusVersion.current) fallback()
    } catch (cause) {
      setError(describeError(cause, chatText(palette, 'Try again')))
    } finally { openBusy.current = false; setBusy(false) }
  }

  return <View>
    <View style={styles.attachmentRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={fileName} accessibilityState={{ busy, disabled: !id }}
        disabled={busy || !id} onPress={() => { void open(false) }} style={({ pressed }) => [styles.attachment, {
          backgroundColor: pressed ? palette.controlPressed : palette.controlSurface,
        }]}>
        {thumbnail ? <Image accessible={false} resizeMode="contain" source={{ uri: thumbnail }} style={styles.thumbnail} /> :
          <View style={styles.fileName}>
            <MaterialIcons name="attach-file" size={20} color={palette.text} />
            <Text style={[styles.fileLabel, { color: palette.text }]}>{fileName}</Text>
          </View>}
        {busy ? <ActivityIndicator color={palette.link} /> : null}
      </Pressable>
      <ChatButton palette={palette} icon="share" label={chatText(palette, 'Share')}
        disabled={busy || !id} onPress={() => { void open(true) }} />
    </View>
    {error ? <Text accessibilityRole="alert" style={{ color: palette.danger }}>{error}</Text> : null}
    {focused && preview ? <ChatSheet title={fileName} palette={palette} close={() => setPreview('')}>
      <Image accessibilityLabel={fileName} resizeMode="contain" source={{ uri: preview }} style={styles.preview}
        onError={() => { setPreview(''); fallback() }} />
    </ChatSheet> : null}
  </View>
}

export function MessageAttachments({ api, messageId, palette, onOpenInWeb }: {
  api: ChatSession; messageId: string; palette: ConversationPalette; onOpenInWeb?: () => void
}) {
  const focused = useChatForeground()
  const [files, setFiles] = useState<ChatRecord[]>([])
  const [error, setError] = useState('')
  const fallback = chatText(palette, 'Try again')
  useEffect(() => {
    if (!focused) return
    let current = true
    void api.get(`/api/v1/knowledge/messages/${encodeURIComponent(messageId)}/attachments`).then(data => {
      if (current) setFiles(records(data))
    }).catch(cause => {
      if (current) setError(describeError(cause, fallback))
    })
    return () => { current = false }
  }, [api, fallback, focused, messageId])
  return <View>{files.map(file => <ChatAttachment key={string(file.id)} api={api} file={file} palette={palette}
    onOpenInWeb={onOpenInWeb} />)}
    {error ? <Text accessibilityRole="alert" style={{ color: palette.danger }}>{error}</Text> : null}
  </View>
}

type Emoji = { glyph: string; name: string; keywords: string; variants: string[] }
const groups: Array<{ name: string; entries: Emoji[] }> = emojiCatalog
const tones = ['✋', '✋🏻', '✋🏼', '✋🏽', '✋🏾', '✋🏿']

export function ChatEmojiPicker({ palette, choose, close }: {
  palette: ConversationPalette; choose: (glyph: string) => void; close: () => void
}) {
  const [query, setQuery] = useState('')
  const [tone, setTone] = useState(0)
  const [category, setCategory] = useState('')
  const search = chatText(palette, 'Search emoji')
  const term = query.trim().toLocaleLowerCase()
  const accent = palette.contentAccent ?? palette.accent
  const onAccent = palette.contentOnAccent ?? palette.onAccent
  return <ChatSheet title={chatText(palette, 'Emoji')} palette={palette} close={close}>
    <ChatTextInput value={query} onChangeText={setQuery} accessibilityLabel={search} placeholder={search}
      palette={palette} style={[styles.field, {
        backgroundColor: palette.controlSurface, borderColor: palette.divider,
      }]} />
    <View accessibilityLabel={chatText(palette, 'Skin tone')} style={styles.emojiGrid}>
      {tones.map((glyph, index) => <Pressable key={glyph} accessibilityRole="button"
        accessibilityState={{ selected: tone === index }} accessibilityLabel={glyph}
        onPress={() => setTone(index)} style={({ pressed }) => [styles.emoji, {
          backgroundColor: pressed ? palette.controlPressed
            : tone === index ? palette.contentSelection ?? palette.controlSurface : undefined,
        }]}>
        <Text style={[styles.glyph, { color: palette.text }]}>{glyph}</Text>
      </Pressable>)}
    </View>
    <View style={styles.categoryBar}>
      <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}>
        {[{ name: '' }, ...groups].map(({ name }) => <Pressable key={name} accessibilityRole="button"
          accessibilityState={{ selected: category === name }} onPress={() => setCategory(name)}
          style={({ pressed }) => [styles.button, {
            backgroundColor: category === name ? accent : pressed ? palette.controlPressed : undefined,
            transform: [{ scale: pressed && category === name ? 0.96 : 1 }],
          }]}>
          <Text style={{ color: category === name ? onAccent : palette.text }}>
            {chatText(palette, name || 'All')}
          </Text>
        </Pressable>)}
      </ScrollView>
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.emojiScroll}>
      {groups.filter(group => !category || group.name === category || term).map(group => {
        const entries = group.entries.filter(entry => !term || entry.glyph === term
          || entry.keywords.toLocaleLowerCase().includes(term) || entry.name.toLocaleLowerCase().includes(term))
        return entries.length ? <View key={group.name}>
          <Text accessibilityRole="header" style={[styles.category, { color: palette.text }]}>
            {chatText(palette, group.name)}
          </Text>
          <View style={styles.emojiGrid}>{entries.map(entry => {
            const glyph = entry.variants[tone - 1] ?? entry.glyph
            return <Pressable key={entry.glyph} accessibilityRole="button" accessibilityLabel={entry.name}
              onPress={() => choose(glyph)}
              style={({ pressed }) => [styles.emoji, {
                backgroundColor: pressed ? palette.controlPressed : undefined,
              }]}>
              <Text style={[styles.glyph, { color: palette.text }]}>{glyph}</Text>
            </Pressable>
          })}</View>
        </View> : null
      })}
    </ScrollView>
  </ChatSheet>
}

const styles = StyleSheet.create({
  messageText: { fontSize: 15, lineHeight: 21 }, bold: { fontWeight: '700' }, italic: { fontStyle: 'italic' },
  mention: { fontWeight: '600', textDecorationLine: 'underline' },
  code: { fontFamily: 'monospace' }, glyph: { fontSize: 22 }, buttonText: { fontSize: 14, fontWeight: '600' },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { paddingHorizontal: 16, paddingBottom: 24, maxHeight: '85%', borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52 },
  heading: { fontSize: 18, fontWeight: '700', flexShrink: 1 },
  button: { minWidth: 44, minHeight: 44, paddingHorizontal: 8, borderRadius: 8,
    justifyContent: 'center', alignItems: 'center' },
  iconButton: { borderRadius: 22, width: 44, paddingHorizontal: 0 },
  attachmentRow: { flexDirection: 'row', alignItems: 'center' },
  attachment: { flex: 1, minHeight: 44, alignItems: 'flex-start', justifyContent: 'center', borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 4, marginVertical: 2, gap: 4 },
  fileName: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  fileLabel: { flexShrink: 1 },
  thumbnail: { width: 220, height: 140, maxWidth: '100%', borderRadius: 8 },
  preview: { width: '100%', height: 320 },
  field: { minHeight: 44, paddingHorizontal: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8 },
  categoryBar: { height: 44, marginVertical: 3 },
  category: { fontWeight: '700', fontSize: 14, paddingVertical: 5 },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  emoji: { width: 44, height: 44, borderRadius: 8, justifyContent: 'center', alignItems: 'center' },
  emojiScroll: { flexShrink: 1, marginTop: 5 },
})
