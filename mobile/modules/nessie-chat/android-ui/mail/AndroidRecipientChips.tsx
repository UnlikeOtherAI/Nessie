import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { colors } from '../WorkspacePrimitives'
import { mailText } from './mailStrings'
import { isValidEmailRecipient } from './mailTypes'

export type RecipientSuggestion = { email: string; name?: string }

export function AndroidRecipientChips({
  labelText, recipients, suggestions, palette, disabled, onChange,
}: {
  labelText: string
  recipients: readonly string[]
  suggestions: readonly RecipientSuggestion[]
  palette: Record<string, string>
  disabled?: boolean
  onChange: (next: string[]) => void
}) {
  const t = (key: string) => mailText(palette, key)
  const theme = colors(palette)
  const [input, setInput] = useState('')
  const [error, setError] = useState('')

  const commit = (raw: string): boolean => {
    const clean = raw.trim().replace(/,$/, '').toLowerCase()
    if (!clean) {
      setError('')
      return true
    }
    if (!isValidEmailRecipient(clean)) {
      setError(t('Enter a valid email address'))
      return false
    }
    setError('')
    setInput('')
    if (!recipients.includes(clean)) {
      onChange([...recipients, clean])
    }
    return true
  }

  const handleTextChange = (value: string) => {
    setError('')
    if (/[,\s]$/.test(value)) {
      const candidate = value.slice(0, -1)
      if (candidate.trim()) {
        if (!commit(candidate)) setInput(value.trim())
        return
      }
    }
    setInput(value)
  }

  const q = input.trim().toLowerCase()
  const filtered = q
    ? suggestions.filter(s =>
        !recipients.includes(s.email.toLowerCase())
        && (s.email.toLowerCase().includes(q) || (s.name ?? '').toLowerCase().includes(q)),
      ).slice(0, 5)
    : []

  return (
    <View style={[styles.wrap, { borderBottomColor: theme.divider }]}>
      <View style={styles.row}>
        <Text style={[styles.label, { color: theme.muted }]}>{labelText}</Text>
        <View style={styles.chipsWrap}>
          {recipients.map(email => (
            <View key={email} style={[styles.chip, {
              backgroundColor: theme.controlSurface, borderColor: theme.divider,
            }]}>
              <Text numberOfLines={1} style={[styles.chipText, { color: theme.ink }]}>{email}</Text>
              {!disabled ? (
                <Pressable accessibilityRole="button" accessibilityLabel={t('Remove')}
                  onPress={() => onChange(recipients.filter(item => item !== email))}>
                  <MaterialIcons name="close" size={14} color={theme.muted} />
                </Pressable>
              ) : null}
            </View>
          ))}
          <TextInput
            value={input}
            editable={!disabled}
            onChangeText={handleTextChange}
            onSubmitEditing={() => { commit(input) }}
            onBlur={() => { if (input.trim()) commit(input) }}
            placeholder={recipients.length === 0 ? t('Add recipient email…') : ''}
            placeholderTextColor={theme.muted}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.input, { color: theme.ink }]}
          />
        </View>
      </View>

      {error ? <Text style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}

      {filtered.length > 0 ? (
        <View style={[styles.suggestions, { backgroundColor: theme.controlSurface, borderColor: theme.divider }]}>
          {filtered.map(item => (
            <Pressable key={item.email} accessibilityRole="button"
              onPress={() => {
                setInput('')
                setError('')
                if (!recipients.includes(item.email.toLowerCase())) {
                  onChange([...recipients, item.email.toLowerCase()])
                }
              }}
              style={[styles.suggestionRow, { borderBottomColor: theme.divider }]}>
              <Text numberOfLines={1} style={[styles.suggestionName, { color: theme.ink }]}>
                {item.name || item.email}
              </Text>
              {item.name ? (
                <Text numberOfLines={1} style={[styles.suggestionEmail, { color: theme.muted }]}>{item.email}</Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 6, gap: 4 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  label: { fontSize: 13, fontWeight: '600', width: 42, paddingTop: 8 },
  chipsWrap: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 100,
    borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 8, paddingVertical: 4, maxWidth: '100%',
  },
  chipText: { fontSize: 13, maxWidth: 210 },
  input: { minWidth: 130, flex: 1, fontSize: 15, paddingVertical: 6, minHeight: 36 },
  error: { fontSize: 12, paddingLeft: 50 },
  suggestions: { marginLeft: 50, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  suggestionRow: { paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  suggestionName: { fontSize: 13, fontWeight: '600' },
  suggestionEmail: { fontSize: 12 },
})
