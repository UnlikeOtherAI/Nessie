import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { NessieIconButton } from '../actions/NessieButton'
import { NessieMoreButton } from '../actions/NessieMenu'
import type { NessieMenuItem } from '../actions/NessieMenu'
import { NessieBadge } from '../marks/NessiePill'
import type { IconName } from '../theme/icons.generated'
import { NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { NessieScope, useNessieStrings, useNessieTheme } from '../theme/theme'
import { size, space } from '../theme/tokens.generated'

/** One action in a bar. */
export type NessieBarAction = {
  id?: string
  icon: IconName
  label: string
  badge?: number
  disabled?: boolean
  onPress: () => void
}

/** What the leading edge of a top bar does: go back one screen, leave a flow, or open the section menu. */
export type NessieBarLeading =
  | { kind: 'back' | 'close'; onPress: () => void }
  /** `label` says what the button opens, where that is not the section menu. */
  | { kind: 'menu'; label?: string; onPress: () => void }

/**
 * The bar at the top of a screen: where you are, the way back, and at most two actions plus “More”.
 * `primary` is the action that finishes the screen, such as Send, and stands outermost.
 * It draws in the bar scope and keeps clear of the status bar.
 */
export function NessieTopBar(props: {
  title: string
  subtitle?: string
  leading?: NessieBarLeading
  actions?: NessieBarAction[]
  overflow?: NessieMenuItem[][]
  primary?: NessieBarAction
}) {
  const theme = useNessieTheme()
  const strings = useNessieStrings()
  const insets = useSafeAreaInsets()
  const palette = theme.bar
  const { leading } = props
  const leadingLabel =
    leading?.kind === 'back' ? strings.back
      : leading?.kind === 'close' ? strings.close
      : (leading?.kind === 'menu' && leading.label) || strings.more
  return (
    <NessieScope scope="bar">
      <View
        style={{
          paddingTop: insets.top,
          backgroundColor: palette.surface,
          borderBottomWidth: size.borderWidth,
          borderBottomColor: palette.divider,
        }}
      >
        <View
          style={{ height: size.barHeight, paddingHorizontal: space.s4, flexDirection: 'row', alignItems: 'center' }}
        >
          {leading ? (
            <NessieIconButton icon={leading.kind} label={leadingLabel} onPress={leading.onPress} />
          ) : (
            <View style={{ width: space.s12 }} />
          )}
          <View style={{ flex: 1, paddingHorizontal: space.s4 }}>
            <NessieText variant="heading" numberOfLines={1} accessibilityRole="header">
              {props.title}
            </NessieText>
            {props.subtitle ? (
              <NessieText variant="caption" color="inkMuted" numberOfLines={1}>
                {props.subtitle}
              </NessieText>
            ) : null}
          </View>
          {(props.actions ?? []).slice(0, 2).map((action) => (
            <BarButton key={action.id ?? action.label} action={action} />
          ))}
          {props.overflow?.length ? <NessieMoreButton sections={props.overflow} /> : null}
          {props.primary ? <BarButton action={props.primary} /> : null}
        </View>
      </View>
    </NessieScope>
  )
}

function BarButton({ action }: { action: NessieBarAction }) {
  return (
    <NessieIconButton
      icon={action.icon}
      label={action.label}
      badge={action.badge}
      disabled={action.disabled}
      onPress={action.onPress}
    />
  )
}

/** One destination of a `NessieTabBar`. */
export type NessieTabItem<Value extends string | number> = {
  value: Value
  title: string
  icon: IconName
  badge?: number
}

/**
 * The bar at the bottom of the app that switches between its sections. Three to five destinations;
 * it never holds an action.
 */
export function NessieTabBar<Value extends string | number>(props: {
  value: Value
  onChange: (value: Value) => void
  items: NessieTabItem<Value>[]
}) {
  const theme = useNessieTheme()
  const insets = useSafeAreaInsets()
  const palette = theme.bar
  return (
    <NessieScope scope="bar">
      <View
        accessibilityRole="tablist"
        style={{
          paddingBottom: insets.bottom,
          paddingHorizontal: space.s4,
          flexDirection: 'row',
          backgroundColor: palette.surface,
          borderTopWidth: size.borderWidth,
          borderTopColor: palette.divider,
        }}
      >
        {props.items.map((item) => {
          const selected = item.value === props.value
          const tint = selected ? palette.link : palette.inkMuted
          return (
            <NessiePressable
              key={String(item.value)}
              feedback="fade"
              onPress={() => props.onChange(item.value)}
              accessibilityRole="tab"
              accessibilityLabel={item.title}
              accessibilityState={{ selected }}
              style={{
                flex: 1,
                height: size.bottomBarHeight,
                alignItems: 'center',
                justifyContent: 'center',
                gap: space.s2,
              }}
            >
              <View>
                <NessieIcon name={item.icon} size="lg" tint={tint} />
                {item.badge && item.badge > 0 ? (
                  <View style={{ position: 'absolute', top: -space.s4, left: space.s12 }}>
                    <NessieBadge count={item.badge} tone="danger" />
                  </View>
                ) : null}
              </View>
              <NessieText variant="micro" tint={tint} numberOfLines={1}>
                {item.title}
              </NessieText>
            </NessiePressable>
          )
        })}
      </View>
    </NessieScope>
  )
}
