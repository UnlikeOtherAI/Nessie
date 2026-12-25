import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import type { ReactNode } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import type { PressableProps, StyleProp, TextProps, TextStyle, ViewStyle } from 'react-native'
import { icons } from './icons.generated'
import type { IconName } from './icons.generated'
import { useNessiePalette, useNessieType } from './theme'
import { elevation, opacity, radius, size } from './tokens.generated'
import type { ColorRole, TextStyleName } from './tokens.generated'

export type NessieTextProps = Omit<TextProps, 'style'> & {
  /** The type role. */
  variant?: TextStyleName
  /** The colour role. */
  color?: ColorRole
  /** A computed colour, such as a tone's text colour. Wins over `color`. */
  tint?: string
  align?: 'left' | 'center' | 'right'
  style?: StyleProp<TextStyle>
}

/** Every piece of text in a screen: a type role and a colour role. */
export function NessieText(props: NessieTextProps) {
  const { variant = 'body', color = 'ink', tint, align, style, ...rest } = props
  const palette = useNessiePalette()
  const type = useNessieType()
  return (
    <Text
      {...rest}
      style={[type[variant], { color: tint ?? palette[color] }, align ? { textAlign: align } : null, style]}
    />
  )
}

export type NessieIconSize = 'sm' | 'md' | 'lg' | 'xl' | 'hero'

const iconPoints: Record<NessieIconSize, number> = {
  sm: size.iconSm,
  md: size.iconMd,
  lg: size.iconLg,
  xl: size.iconXl,
  hero: size.iconHero,
}

/** One icon from the shared vocabulary. Decorative unless given a label. */
export function NessieIcon(props: {
  name: IconName
  size?: NessieIconSize
  color?: ColorRole
  tint?: string
  label?: string
}) {
  const palette = useNessiePalette()
  const points = iconPoints[props.size ?? 'md']
  return (
    <MaterialIcons
      name={icons[props.name].material as keyof typeof MaterialIcons.glyphMap}
      size={points}
      color={props.tint ?? palette[props.color ?? 'ink']}
      accessible={props.label !== undefined}
      accessibilityLabel={props.label}
      importantForAccessibility={props.label === undefined ? 'no' : 'yes'}
      style={{ width: points, height: points, textAlign: 'center' }}
    />
  )
}

export type NessiePressableProps = Omit<PressableProps, 'style' | 'children'> & {
  /** `highlight` for a row, a card, a tile; `fade` for an icon, a link, a chip. */
  feedback?: 'highlight' | 'fade'
  style?: StyleProp<ViewStyle>
  children?: ReactNode
}

/** Press feedback for every tappable area: a ripple on Android, a highlight or a fade on iOS. */
export function NessiePressable(props: NessiePressableProps) {
  const { feedback = 'highlight', style, disabled, children, ...rest } = props
  const palette = useNessiePalette()
  return (
    <Pressable
      accessibilityRole="button"
      {...rest}
      disabled={disabled}
      android_ripple={feedback === 'highlight' ? { color: palette.surfacePressed } : undefined}
      style={({ pressed }) => [
        style,
        pressed && feedback === 'highlight' && Platform.OS === 'ios'
          ? { backgroundColor: palette.surfacePressed }
          : null,
        pressed && feedback === 'fade' ? { opacity: opacity.pressed } : null,
        disabled ? { opacity: opacity.disabled } : null,
      ]}
    >
      {children}
    </Pressable>
  )
}

/** Lifts a floating surface off the page. */
export function elevationStyle(step: keyof typeof elevation): ViewStyle {
  const value = elevation[step]
  return Platform.select<ViewStyle>({
    android: { elevation: value.android },
    default: {
      shadowColor: '#000000',
      shadowOpacity: value.opacity,
      shadowRadius: value.blur / 2,
      shadowOffset: { width: 0, height: value.y },
    },
  })
}

/** A hairline between rows or regions. Depth on a page comes from these and from spacing, never from nested cards. */
export function NessieDivider(props: { inset?: number }) {
  const palette = useNessiePalette()
  return (
    <View
      style={{ height: size.borderWidth, marginLeft: props.inset ?? 0, backgroundColor: palette.divider }}
      importantForAccessibility="no"
    />
  )
}

/** A rounded rectangle at a token radius. */
export const rounded = (value: number = radius.lg): ViewStyle => ({ borderRadius: value })
