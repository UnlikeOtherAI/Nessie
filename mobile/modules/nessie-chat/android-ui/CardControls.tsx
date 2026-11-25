import type { ReactNode } from 'react'
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import type { CardPalette } from './card-model'
import { chatText } from './strings'

export function CardPanel({ children, palette }: { children: ReactNode; palette: CardPalette }) {
  return <View style={[cardStyles.panel, { borderColor: palette.muted ?? '#6b7280' }]}>{children}</View>
}

export function CardText({ children, palette, tone = 'body' }: {
  children: ReactNode; palette: CardPalette; tone?: 'body' | 'caption' | 'title'
}) {
  return <Text selectable style={[cardStyles[tone],
    { color: tone === 'caption' ? palette.muted ?? palette.ink ?? '#202124' : palette.ink ?? '#202124' }]}
  >{children}</Text>
}

export function CardButton({ label, description, palette, onPress, disabled, selected, primary, role = 'button' }: {
  label: string; description?: string; palette: CardPalette; onPress: () => void; disabled?: boolean;
  selected?: boolean; primary?: boolean; role?: 'button' | 'radio' | 'checkbox' | 'link'
}) {
  const accent = palette.accent ?? '#2458aa'
  const checked = role === 'radio' || role === 'checkbox' ? selected : undefined
  return <Pressable accessibilityRole={role} accessibilityState={{ disabled, checked }}
    disabled={disabled} onPress={onPress} style={({ pressed }) => [cardStyles.button,
      { borderColor: accent, backgroundColor: primary || selected ? accent : undefined,
        opacity: disabled ? 0.55 : pressed ? 0.75 : 1 }]}
  >
    <Text style={{ color: primary || selected ? palette.onAccent ?? '#fff' : palette.ink ?? '#202124',
      fontWeight: '600' }}>{label}</Text>
    {description ? <Text style={{ color: primary || selected ? palette.onAccent ?? '#fff' : palette.muted ?? '#555' }}>
      {description}
    </Text> : null}
  </Pressable>
}

export function WebCardButton({ palette, open }: { palette: CardPalette; open?: () => void }) {
  return open ? <CardButton label={chatText(palette, 'Open conversation')} palette={palette} onPress={open} /> : null
}

export function openCardLink(href: string, onFailure?: () => void) {
  // The caller has already resolved the URL through the card's shared schema.
  void Linking.openURL(href).catch(() => onFailure?.())
}

export const cardStyles = StyleSheet.create({
  panel: { padding: 11, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, gap: 8, alignSelf: 'stretch' },
  column: { gap: 7 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 7 },
  title: { fontSize: 15, fontWeight: '600', flexShrink: 1 },
  body: { fontSize: 14, flexShrink: 1 },
  caption: { fontSize: 12, flexShrink: 1 },
  button: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 7,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, alignSelf: 'flex-start', maxWidth: '100%', gap: 3 },
  input: { minHeight: 44, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 9,
    paddingVertical: 7, width: '100%' },
})
