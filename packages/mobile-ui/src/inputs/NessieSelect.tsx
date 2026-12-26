import { useCallback, useEffect, useRef } from 'react'
import { ScrollView, View } from 'react-native'
import { NessieIconButton } from '../actions/NessieButton'
import { NessieMenuPopover, useAnchor } from '../actions/NessieMenu'
import { NessieBadge } from '../marks/NessiePill'
import type { IconName } from '../theme/icons.generated'
import { NessieDivider, NessieIcon, NessiePressable, NessieText, elevationStyle } from '../theme/primitives'
import { useNessiePalette, useNessieStrings } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'
import { fieldChrome } from './NessieTextField'

/** One choice of a select, a segmented control or a choice list. */
export type NessieOption<Value extends string | number> = {
  value: Value
  title: string
  detail?: string
  icon?: IconName
}

/** Picks one of a short, fixed list from a menu. For a long or searchable list use `NessieSelectSheet`. */
export function NessieSelect<Value extends string | number>(props: {
  placeholder: string
  value: Value | null
  onChange: (value: Value) => void
  options: NessieOption<Value>[]
  hasError?: boolean
  disabled?: boolean
}) {
  const palette = useNessiePalette()
  const { ref, anchor, open, close } = useAnchor()
  const current = props.options.find((option) => option.value === props.value)
  return (
    <>
      <View ref={ref} collapsable={false}>
        <NessiePressable
          feedback="fade"
          onPress={open}
          disabled={props.disabled}
          accessibilityLabel={props.placeholder}
          accessibilityValue={{ text: current?.title ?? '' }}
          style={fieldChrome(palette, { focused: anchor !== null, hasError: props.hasError ?? false })}
        >
          <NessieText variant="body" color={current ? 'ink' : 'inkSubtle'} style={{ flex: 1 }}>
            {current?.title ?? props.placeholder}
          </NessieText>
          <NessieIcon name="unfold" size="sm" color="inkSubtle" />
        </NessiePressable>
      </View>
      <NessieMenuPopover
        anchor={anchor}
        onClose={close}
        sections={[
          props.options.map((option) => ({
            id: String(option.value),
            title: option.title,
            icon: option.icon,
            selected: option.value === props.value,
            onPress: () => props.onChange(option.value),
          })),
        ]}
      />
    </>
  )
}

/** Switches between two to four views of the same thing. More than four, or long titles: use `NessieTabStrip`. */
export function NessieSegmentedControl<Value extends string | number>(props: {
  /** Spoken, not shown. */
  label: string
  value: Value
  onChange: (value: Value) => void
  options: NessieOption<Value>[]
}) {
  const palette = useNessiePalette()
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={props.label}
      style={{
        flexDirection: 'row',
        padding: space.s2,
        borderRadius: radius.md,
        backgroundColor: palette.surfaceRaised,
      }}
    >
      {props.options.map((option) => {
        const selected = option.value === props.value
        return (
          <NessiePressable
            key={String(option.value)}
            feedback="fade"
            onPress={() => props.onChange(option.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            style={[
              {
                flex: 1,
                minHeight: size.controlCompact - space.s4,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: radius.sm,
                backgroundColor: selected ? palette.surface : 'transparent',
              },
              selected ? elevationStyle('raised') : null,
            ]}
          >
            <NessieText
              variant={selected ? 'labelStrong' : 'label'}
              color={selected ? 'ink' : 'inkMuted'}
              numberOfLines={1}
            >
              {option.title}
            </NessieText>
          </NessiePressable>
        )
      })}
    </View>
  )
}

/** One tab of a `NessieTabStrip`. */
export type NessieTab<Value extends string | number> = { value: Value; title: string; count?: number }

/** The sections of a screen, as a strip that scrolls sideways. It sits under the top bar and never wraps. */
export function NessieTabStrip<Value extends string | number>(props: {
  value: Value
  onChange: (value: Value) => void
  tabs: NessieTab<Value>[]
}) {
  const palette = useNessiePalette()
  const strip = useRef<ScrollView>(null)
  const width = useRef(0)
  const middles = useRef(new Map<Value, number>())
  // Brings the chosen tab into view whole, with the ones beside it.
  const reveal = useCallback((value: Value, animated: boolean) => {
    const middle = middles.current.get(value)
    if (middle === undefined || !width.current) return
    strip.current?.scrollTo({ x: Math.max(0, middle - width.current / 2), animated })
  }, [])
  useEffect(() => reveal(props.value, true), [props.value, reveal])
  return (
    <View>
      <ScrollView
        ref={strip}
        horizontal
        onLayout={(event) => {
          width.current = event.nativeEvent.layout.width
          reveal(props.value, false)
        }}
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        contentContainerStyle={{ gap: space.s20, paddingHorizontal: space.s16 }}
      >
        {props.tabs.map((tab) => {
          const selected = tab.value === props.value
          return (
            <NessiePressable
              key={String(tab.value)}
              feedback="fade"
              onPress={() => props.onChange(tab.value)}
              onLayout={({ nativeEvent: { layout } }) => {
                middles.current.set(tab.value, layout.x + layout.width / 2)
                if (selected) reveal(tab.value, false)
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              style={{
                minHeight: size.touchTarget,
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.s6,
                borderBottomWidth: space.s2,
                borderBottomColor: selected ? palette.accent : 'transparent',
              }}
            >
              <NessieText variant={selected ? 'labelStrong' : 'label'} color={selected ? 'ink' : 'inkMuted'}>
                {tab.title}
              </NessieText>
              {tab.count ? <NessieBadge count={tab.count} tone={selected ? 'accent' : 'neutral'} /> : null}
            </NessiePressable>
          )
        })}
      </ScrollView>
      <NessieDivider />
    </View>
  )
}

/** A small whole number, changed one step at a time. `label` is spoken, not shown. */
export function NessieStepper(props: {
  label: string
  value: number
  onChange: (value: number) => void
  min: number
  max: number
}) {
  const strings = useNessieStrings()
  const { value, min, max, onChange } = props
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={props.label}
      accessibilityValue={{ min, max, now: value }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'increment' && value < max) onChange(value + 1)
        if (event.nativeEvent.actionName === 'decrement' && value > min) onChange(value - 1)
      }}
      style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: space.s4 }}
    >
      <NessieIconButton
        icon="minus"
        label={strings.decrease}
        variant="tinted"
        size="compact"
        disabled={value <= min}
        onPress={() => onChange(value - 1)}
      />
      <NessieText variant="bodyStrong" align="center" style={{ minWidth: space.s32, fontVariant: ['tabular-nums'] }}>
        {String(value)}
      </NessieText>
      <NessieIconButton
        icon="plus"
        label={strings.increase}
        variant="tinted"
        size="compact"
        disabled={value >= max}
        onPress={() => onChange(value + 1)}
      />
    </View>
  )
}
