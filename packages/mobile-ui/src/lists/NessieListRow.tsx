import type { ReactElement, ReactNode } from 'react'
import { ActivityIndicator, Switch, View } from 'react-native'
import { NessieBadge, NessieDot, NessiePill } from '../marks/NessiePill'
import { NessieBrandMark } from '../marks/NessieBrandMark'
import type { NessieMarkName } from '../marks/NessieBrandMark'
import { NessieStageMark } from '../marks/NessieStageMark'
import type { NessieStage } from '../marks/NessieStageMark'
import type { IconName } from '../theme/icons.generated'
import { NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { toneFill, useNessiePalette } from '../theme/theme'
import type { NessieTone } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'

/** The bones of every row: something leading, the content, something trailing. Use it for a row no other row fits. */
export function NessieRowLayout(props: { leading?: ReactNode; trailing?: ReactNode; children: ReactNode }) {
  return (
    <View
      style={{
        minHeight: size.rowMinHeight,
        paddingHorizontal: space.s16,
        paddingVertical: space.s8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.s12,
      }}
    >
      {props.leading}
      <View style={{ flex: 1 }}>{props.children}</View>
      {props.trailing}
    </View>
  )
}

/** What a row shows before its text. `dot` is an unread or live mark. */
export type NessieRowLeading =
  | { kind: 'icon'; name: IconName; tone?: NessieTone }
  | { kind: 'avatar'; avatar: ReactElement }
  | { kind: 'dot'; tone: NessieTone }
  | { kind: 'mark'; name: NessieMarkName }
  | { kind: 'stage'; stage: NessieStage }

/**
 * What a row shows after its text. `chevron`: the row opens something. `value`: the current value
 * of what it opens. `check`: the row is the chosen one.
 */
export type NessieRowAccessory =
  | { kind: 'chevron' }
  | { kind: 'value'; text: string }
  | { kind: 'check' }
  | { kind: 'badge'; count: number }
  | { kind: 'pill'; text: string; tone?: NessieTone }

/** A lifecycle stage named under a row's text: the stage's mark and name, in its colour. */
export type NessieStageTag = { name: string; stage: NessieStage }

/**
 * The row of every list: a title, an optional second line, an optional time or amount beside the
 * title, a leading mark and a trailing accessory. With `onPress` the whole row is the button.
 * A row that has both a time and a badge or pill puts the badge under the time, on the second line.
 */
export function NessieListRow(props: {
  title: string
  subtitle?: string
  meta?: string
  leading?: NessieRowLeading
  accessory?: NessieRowAccessory
  isEmphasized?: boolean
  isSelected?: boolean
  destructive?: boolean
  /** How many lines the title may take before it is cut. Two unless told. */
  titleLines?: number
  subtitleLines?: number
  stageTag?: NessieStageTag
  /** Spoken in place of the button's visible text, for icons and abbreviated counts. */
  accessibilityLabel?: string
  onPress?: () => void
}) {
  const { leading, accessory, destructive = false } = props
  const palette = useNessiePalette()
  const leadingView =
    leading?.kind === 'icon' ? (
      <NessieIcon
        name={leading.name}
        size="lg"
        tint={
          destructive
            ? palette.dangerText
            : !leading.tone || leading.tone === 'neutral'
              ? palette.inkSubtle
              : toneFill(palette, leading.tone)
        }
      />
    ) : leading?.kind === 'avatar' ? (
      leading.avatar
    ) : leading?.kind === 'dot' ? (
      <NessieDot tone={leading.tone} />
    ) : leading?.kind === 'mark' ? (
      <NessieBrandMark name={leading.name} size="lg" />
    ) : leading?.kind === 'stage' ? (
      <NessieStageMark stage={leading.stage} size="lg" />
    ) : null
  const chevron = <NessieIcon name="chevronRight" size="sm" color="inkSubtle" />
  const accessoryView =
    accessory?.kind === 'chevron' ? (
      chevron
    ) : accessory?.kind === 'value' ? (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s4, maxWidth: '50%' }}>
        <NessieText variant="body" color="inkMuted" numberOfLines={1} style={{ flexShrink: 1 }}>
          {accessory.text}
        </NessieText>
        {chevron}
      </View>
    ) : accessory?.kind === 'check' ? (
      <NessieIcon name="check" color="link" />
    ) : accessory?.kind === 'badge' ? (
      <NessieBadge count={accessory.count} />
    ) : accessory?.kind === 'pill' ? (
      <NessiePill text={accessory.text} tone={accessory.tone} />
    ) : null
  // A badge or pill sits under the time, on the second line, so the title keeps its width.
  const stacksAccessory = Boolean(props.meta) && (accessory?.kind === 'badge' || accessory?.kind === 'pill')
  const subtitleView = props.subtitle ? (
    <NessieText
      variant="label"
      color="inkMuted"
      numberOfLines={props.subtitleLines ?? 2}
      style={stacksAccessory ? { flex: 1 } : undefined}
    >
      {props.subtitle}
    </NessieText>
  ) : null
  const row = (
    <View
      accessible={!props.onPress && !!props.accessibilityLabel}
      accessibilityLabel={!props.onPress ? props.accessibilityLabel : undefined}
      style={{ backgroundColor: props.isSelected ? palette.accentSoft : 'transparent' }}
    >
      <NessieRowLayout leading={leadingView} trailing={stacksAccessory ? null : accessoryView}>
        <View style={{ gap: space.s2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.s8 }}>
            <NessieText
              variant={props.isEmphasized ? 'bodyStrong' : 'body'}
              color={destructive ? 'dangerText' : 'ink'}
              numberOfLines={props.titleLines ?? 2}
              style={{ flex: 1 }}
            >
              {props.title}
            </NessieText>
            {props.meta ? (
              <NessieText variant="caption" color="inkSubtle" numberOfLines={1}>
                {props.meta}
              </NessieText>
            ) : null}
          </View>
          {stacksAccessory ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.s8 }}>
              {subtitleView}
              {accessoryView}
            </View>
          ) : (
            subtitleView
          )}
          {props.stageTag ? <NessiePill text={props.stageTag.name} stage={props.stageTag.stage} /> : null}
        </View>
      </NessieRowLayout>
    </View>
  )
  if (!props.onPress) return row
  return (
    <NessiePressable
      onPress={props.onPress}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: props.isSelected }}
    >
      {row}
    </NessiePressable>
  )
}

/** A fact: a label and its value. With a tone the value is a pill. */
export function NessieValueRow(props: { label: string; value: string; isMonospaced?: boolean; tone?: NessieTone }) {
  return (
    <View accessible>
      <NessieRowLayout>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'baseline',
            columnGap: space.s12,
            rowGap: space.s2,
          }}
        >
          <NessieText variant="body" color="inkMuted" style={{ flexGrow: 1 }}>
            {props.label}
          </NessieText>
          {props.tone ? (
            <NessiePill text={props.value} tone={props.tone} />
          ) : (
            <NessieText variant={props.isMonospaced ? 'mono' : 'body'} selectable style={{ flexShrink: 1 }}>
              {props.value}
            </NessieText>
          )}
        </View>
      </NessieRowLayout>
    </View>
  )
}

/**
 * A setting that is on or off. It saves the moment it changes; there is no Save button beside it.
 * `lockedReason` says why it cannot be changed and replaces the detail line.
 */
export function NessieSwitchRow(props: {
  title: string
  detail?: string
  icon?: IconName
  /** A service's own mark, in place of `icon`. */
  mark?: NessieMarkName
  value: boolean
  onChange: (value: boolean) => void
  isBusy?: boolean
  lockedReason?: string
}) {
  const palette = useNessiePalette()
  const line = props.lockedReason ?? props.detail
  return (
    <NessieRowLayout
      leading={
        props.mark ? (
          <NessieBrandMark name={props.mark} size="lg" />
        ) : props.icon ? (
          <NessieIcon name={props.icon} size="lg" color="inkSubtle" />
        ) : null
      }
      trailing={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s8 }}>
          {props.isBusy ? <ActivityIndicator size="small" color={palette.inkSubtle} /> : null}
          <Switch
            value={props.value}
            onValueChange={props.onChange}
            disabled={props.lockedReason !== undefined}
            accessibilityLabel={props.title}
            accessibilityHint={line}
            trackColor={{ false: palette.surfacePressed, true: palette.accent }}
            thumbColor={palette.onAccent}
            ios_backgroundColor={palette.surfacePressed}
          />
        </View>
      }
    >
      <View style={{ gap: space.s2 }}>
        <NessieText variant="body">{props.title}</NessieText>
        {line ? (
          <NessieText variant="footnote" color="inkMuted">
            {line}
          </NessieText>
        ) : null}
      </View>
    </NessieRowLayout>
  )
}

/** `single`: one of several. `multiple`: any number of several. */
export type NessieChoiceKind = 'single' | 'multiple'

/** The mark of a choice row: a radio for one of several, a checkbox for any number. */
export function NessieSelectionMark(props: { kind: NessieChoiceKind; isOn: boolean; isMixed?: boolean }) {
  const name: IconName =
    props.kind === 'single'
      ? props.isOn
        ? 'radioOn'
        : 'radioOff'
      : props.isMixed
        ? 'checkboxMixed'
        : props.isOn
          ? 'checkboxOn'
          : 'checkboxOff'
  return <NessieIcon name={name} size="lg" color={props.isOn || props.isMixed ? 'accent' : 'inkSubtle'} />
}

/** One choice of a list of choices, with room for a line that explains it. */
export function NessieChoiceRow(props: {
  title: string
  detail?: string
  kind?: NessieChoiceKind
  isSelected: boolean
  onPress: () => void
  /** Why this choice cannot be taken; it stays in the list, dimmed. */
  lockedReason?: string
  /** Dims a choice that is only busy. */
  disabled?: boolean
  /** Draws the title as a sample of what it names, a font's own family. */
  titleFontFamily?: string
}) {
  const kind = props.kind ?? 'single'
  const closed = props.disabled || props.lockedReason !== undefined
  return (
    <NessiePressable
      onPress={props.onPress}
      disabled={closed}
      accessibilityRole={kind === 'single' ? 'radio' : 'checkbox'}
      accessibilityState={{ checked: props.isSelected, disabled: closed }}
    >
      <NessieRowLayout leading={<NessieSelectionMark kind={kind} isOn={props.isSelected} />}>
        <View style={{ gap: space.s2 }}>
          <NessieText
            variant="body"
            style={props.titleFontFamily ? { fontFamily: props.titleFontFamily } : undefined}
          >
            {props.title}
          </NessieText>
          {[props.detail, props.lockedReason].map((line) =>
            line ? (
              <NessieText key={line} variant="footnote" color="inkMuted">
                {line}
              </NessieText>
            ) : null,
          )}
        </View>
      </NessieRowLayout>
    </NessiePressable>
  )
}

/** One more fact of a data row: a label and its value, and for a bar its share of the largest, 0 to 1. */
export type NessieDataCell = { label: string; value: string; share?: number }

/** How much of the largest value this one is; the value beside it says the number. */
function CellBar(props: { share: number }) {
  const palette = useNessiePalette()
  const share = Math.max(0, Math.min(props.share, 1))
  return (
    <View
      style={{ height: space.s4, borderRadius: radius.full, overflow: 'hidden', backgroundColor: palette.surfaceSunken }}
    >
      <View style={{ width: `${share * 100}%`, height: '100%', backgroundColor: palette.accent }} />
    </View>
  )
}

/**
 * A record on a phone: what a table row becomes. The title and the amount lead; the status is a
 * pill; any further columns are label and value pairs underneath.
 */
export function NessieDataRow(props: {
  title: string
  subtitle?: string
  amount?: string
  status?: string
  statusTone?: NessieTone
  cells?: NessieDataCell[]
  onPress?: () => void
}) {
  const row = (
    <View
      style={{ minHeight: size.rowMinHeight, paddingHorizontal: space.s16, paddingVertical: space.s12, gap: space.s8 }}
    >
      <View style={{ flexDirection: 'row', gap: space.s12 }}>
        <View style={{ flex: 1, gap: space.s2 }}>
          <NessieText variant="bodyStrong">{props.title}</NessieText>
          {props.subtitle ? (
            <NessieText variant="label" color="inkMuted">
              {props.subtitle}
            </NessieText>
          ) : null}
        </View>
        <View style={{ alignItems: 'flex-end', gap: space.s4 }}>
          {props.amount ? (
            <NessieText variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
              {props.amount}
            </NessieText>
          ) : null}
          {props.status ? <NessiePill text={props.status} tone={props.statusTone} /> : null}
        </View>
      </View>
      {props.cells?.length ? (
        <View style={{ gap: space.s2 }}>
          {props.cells.map((cell) => (
            <View key={cell.label} style={{ gap: space.s2 }}>
              <View style={{ flexDirection: 'row', gap: space.s12 }}>
                <NessieText variant="caption" color="inkSubtle" style={{ flex: 1 }}>
                  {cell.label}
                </NessieText>
                <NessieText variant="label" color="inkMuted" align="right" style={{ fontVariant: ['tabular-nums'] }}>
                  {cell.value}
                </NessieText>
              </View>
              {cell.share == null ? null : <CellBar share={cell.share} />}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  )
  if (!props.onPress) return <View accessible>{row}</View>
  return <NessiePressable onPress={props.onPress}>{row}</NessiePressable>
}
