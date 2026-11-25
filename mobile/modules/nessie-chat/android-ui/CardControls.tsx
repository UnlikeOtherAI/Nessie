import type { ReactNode } from 'react'
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { cardButtonColors, type CardSemanticColor, type CardTheme } from './card-theme'
import { chatText } from './strings'

export function CardPanel({ children, palette }: { children: ReactNode; palette: CardTheme }) {
  return <View style={[cardStyles.panel, { borderColor: palette.divider, backgroundColor: palette.surface }]}>
    {children}
  </View>
}

export function CardText({ children, palette, tone = 'body', semantic }: {
  children: ReactNode; palette: CardTheme; tone?: 'body' | 'caption' | 'title'; semantic?: CardSemanticColor
}) {
  const color = semantic ? palette[semantic] : tone === 'caption' ? palette.textMuted : palette.text
  return <Text selectable selectionColor={palette.contentSelection} style={[cardStyles[tone], { color }]}>
    {children}
  </Text>
}

export function CardButton({ label, description, palette, onPress, disabled, selected, primary, role = 'button',
  semantic, expanded, accessibilityLabel }: {
  label: string; description?: string; palette: CardTheme; onPress: () => void; disabled?: boolean;
  selected?: boolean; primary?: boolean; role?: 'button' | 'radio' | 'checkbox' | 'link';
  semantic?: CardSemanticColor; expanded?: boolean; accessibilityLabel?: string
}) {
  const checked = role === 'radio' || role === 'checkbox' ? selected : undefined
  const colors = cardButtonColors(palette, { disabled, selected, primary,
    semantic: semantic ?? (role === 'link' ? 'link' : undefined) })
  return <Pressable accessibilityRole={role} accessibilityLabel={accessibilityLabel}
    accessibilityState={{ disabled, checked, expanded, selected: checked === undefined ? selected : undefined }}
    disabled={disabled} onPress={onPress} style={({ pressed }) => [cardStyles.button, {
      borderColor: colors.borderColor,
      backgroundColor: pressed ? colors.pressedBackgroundColor : colors.backgroundColor,
      transform: pressed && !disabled ? [{ scale: 0.97 }] : undefined,
    }]}
  >
    <Text style={{ color: colors.color, fontWeight: '600' }}>{label}</Text>
    {description ? <Text style={{ color: colors.descriptionColor }}>{description}</Text> : null}
  </Pressable>
}

export function WebCardButton({ palette, open }: { palette: CardTheme; open?: () => void }) {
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
