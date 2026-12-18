import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { ActivityIndicator, View } from 'react-native'
import type { IconName } from '../theme/icons.generated'
import { NessieIcon, NessiePressable, NessieText, elevationStyle } from '../theme/primitives'
import { useNessiePalette, useNessieStrings } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'
import { NessieBadge } from '../marks/NessiePill'

/**
 * `primary`: the one action a screen is for; accent fill; at most one per screen or sheet.
 * `secondary`: any other action; bordered. `tinted`: an action that belongs to the thing beside it.
 * `plain`: an action inside running content; text only.
 */
export type NessieButtonVariant = 'primary' | 'secondary' | 'tinted' | 'plain'
export type NessieButtonSize = 'regular' | 'compact'

/** Whether the buttons being drawn share a `NessieButtonRow`, where a full-width one takes a share of the row. */
const ButtonRowContext = createContext(false)

/** A button with a title, an optional icon and a busy state. */
export function NessieButton(props: {
  title: string
  icon?: IconName
  variant?: NessieButtonVariant
  size?: NessieButtonSize
  destructive?: boolean
  fullWidth?: boolean
  isLoading?: boolean
  disabled?: boolean
  onPress: () => void
}) {
  const { title, icon, variant = 'secondary', destructive = false, fullWidth = false, isLoading = false } = props
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const sharesRow = useContext(ButtonRowContext)
  const compact = props.size === 'compact'
  const foreground =
    variant === 'primary'
      ? palette.onAccent
      : destructive
        ? palette.dangerText
        : variant === 'secondary'
          ? palette.ink
          : palette.link
  const fill =
    variant === 'primary'
      ? destructive
        ? palette.danger
        : palette.accent
      : variant === 'secondary'
        ? palette.surface
        : variant === 'tinted'
          ? destructive
            ? palette.dangerSoft
            : palette.accentSoft
          : 'transparent'
  return (
    <NessiePressable
      feedback={variant === 'secondary' ? 'highlight' : 'fade'}
      disabled={props.disabled}
      onPress={isLoading ? undefined : props.onPress}
      accessibilityLabel={title}
      accessibilityState={{ disabled: props.disabled, busy: isLoading }}
      accessibilityValue={isLoading ? { text: strings.loading } : undefined}
      style={{
        minHeight: size.touchTarget,
        justifyContent: 'center',
        alignSelf: fullWidth ? 'stretch' : 'flex-start',
        flexGrow: fullWidth && sharesRow ? 1 : 0,
      }}
    >
      <View
        style={{
          minHeight: compact ? size.controlCompact : size.controlRegular,
          paddingHorizontal: variant === 'plain' ? space.s4 : space.s16,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: space.s8,
          borderRadius: radius.md,
          backgroundColor: fill,
          borderWidth: variant === 'secondary' ? size.borderWidth : 0,
          borderColor: palette.border,
        }}
      >
        {isLoading ? (
          <ActivityIndicator size="small" color={foreground} />
        ) : icon ? (
          <NessieIcon name={icon} size="sm" tint={foreground} />
        ) : null}
        <NessieText variant={compact ? 'labelStrong' : 'bodyStrong'} tint={foreground} align="center">
          {title}
        </NessieText>
      </View>
    </NessiePressable>
  )
}

/** A text action inside running content: “Open in browser”, “Show all”. */
export function NessieLink(props: { title: string; icon?: IconName; destructive?: boolean; onPress: () => void }) {
  const palette = useNessiePalette()
  const tint = props.destructive ? palette.dangerText : palette.link
  return (
    <NessiePressable
      feedback="fade"
      onPress={props.onPress}
      accessibilityRole="link"
      style={{ minHeight: size.touchTarget, flexDirection: 'row', alignItems: 'center', gap: space.s4 }}
    >
      <NessieText variant="labelStrong" tint={tint}>
        {props.title}
      </NessieText>
      {props.icon ? <NessieIcon name={props.icon} size="sm" tint={tint} /> : null}
    </NessiePressable>
  )
}

/**
 * Two or three buttons that decide one thing. They sit side by side and wrap when the column is
 * narrow or the text is large. Put the action that goes ahead first.
 */
export function NessieButtonRow(props: { children: ReactNode }) {
  return (
    <ButtonRowContext.Provider value>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s8 }}>{props.children}</View>
    </ButtonRowContext.Provider>
  )
}

/**
 * `plain`: the icon alone, for bars, rows and toolbars. `tinted`: on a soft disc, for an action that
 * belongs to the content beside it. `filled`: on an accent disc, for Send or the one action of a compact control.
 */
export type NessieIconButtonVariant = 'plain' | 'tinted' | 'filled'

/** A button that is only an icon. It always has a spoken label and a full-size touch target. */
export function NessieIconButton(props: {
  icon: IconName
  label: string
  variant?: NessieIconButtonVariant
  size?: NessieButtonSize
  badge?: number
  disabled?: boolean
  onPress: () => void
}) {
  const { variant = 'plain' } = props
  const palette = useNessiePalette()
  const compact = props.size === 'compact'
  const disc = compact ? size.avatarSm : size.controlCompact
  const foreground = variant === 'plain' ? palette.ink : variant === 'tinted' ? palette.link : palette.onAccent
  const fill = variant === 'plain' ? 'transparent' : variant === 'tinted' ? palette.accentSoft : palette.accent
  return (
    <NessiePressable
      feedback="fade"
      disabled={props.disabled}
      onPress={props.onPress}
      accessibilityLabel={props.label}
      style={{
        minWidth: size.touchTarget,
        minHeight: size.touchTarget,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          width: disc,
          height: disc,
          borderRadius: radius.full,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: fill,
        }}
      >
        <NessieIcon name={props.icon} size={compact ? 'md' : 'lg'} tint={foreground} />
      </View>
      {props.badge && props.badge > 0 ? (
        <View style={{ position: 'absolute', top: space.s2, right: 0 }}>
          <NessieBadge count={props.badge} />
        </View>
      ) : null}
    </NessiePressable>
  )
}

/** The floating action of a list: compose, add. One per screen, bottom trailing, above the tab bar. */
export function NessieFAB(props: { icon: IconName; label: string; title?: string; onPress: () => void }) {
  const palette = useNessiePalette()
  return (
    <NessiePressable
      feedback="fade"
      onPress={props.onPress}
      accessibilityLabel={props.label}
      style={[
        {
          minWidth: size.fab,
          minHeight: size.fab,
          paddingHorizontal: props.title ? space.s20 : 0,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          alignSelf: 'flex-start',
          gap: space.s8,
          borderRadius: props.title ? radius.full : radius.xl,
          backgroundColor: palette.accent,
        },
        elevationStyle('floating'),
      ]}
    >
      <NessieIcon name={props.icon} size="lg" tint={palette.onAccent} />
      {props.title ? (
        <NessieText variant="bodyStrong" tint={palette.onAccent}>
          {props.title}
        </NessieText>
      ) : null}
    </NessiePressable>
  )
}
