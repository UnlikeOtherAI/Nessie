import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { NessieRowLayout } from '../lists/NessieListRow'
import { NessieDot, NessiePill } from '../marks/NessiePill'
import type { IconName } from '../theme/icons.generated'
import { NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { toneFill, toneIcon, toneSoft, toneText, useNessiePalette, useNessieStrings } from '../theme/theme'
import type { NessieTone } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'

/** Internal: set by a grid that gives each tile its width, so the card fills it. */
export const NessieCardFills = createContext(false)

/**
 * A framed surface for one self-contained thing: a card in a conversation, a result, a summary.
 * It fills a phone's column and stops at a readable width on a tablet. A card never holds another card.
 */
export function NessieCard(props: { children: ReactNode }) {
  const palette = useNessiePalette()
  const fills = useContext(NessieCardFills)
  return (
    <View
      style={{
        maxWidth: fills ? undefined : size.readableWidth,
        alignSelf: 'stretch',
        borderRadius: radius.lg,
        backgroundColor: palette.surface,
      }}
    >
      <View
        style={{
          padding: space.s12,
          gap: space.s8,
          borderRadius: radius.lg,
          borderWidth: size.borderWidth,
          borderColor: palette.border,
          backgroundColor: palette.surfaceRaised,
        }}
      >
        {props.children}
      </View>
    </View>
  )
}

/** A card's title with an optional line above it and a status beside it. */
export function NessieCardHeader(props: { title: string; eyebrow?: string; status?: string; tone?: NessieTone }) {
  return (
    <View accessible style={{ gap: space.s2 }}>
      {props.eyebrow ? (
        <NessieText variant="captionStrong" color="inkMuted">
          {props.eyebrow}
        </NessieText>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: space.s8 }}>
        <NessieText variant="labelStrong" style={{ flexGrow: 1, flexShrink: 1 }}>
          {props.title}
        </NessieText>
        {props.status ? <NessiePill text={props.status} tone={props.tone} /> : null}
      </View>
    </View>
  )
}

/** A quoted region inside a card or a page: a preview, an excerpt, what will be sent. Not a second card. */
export function NessieInset(props: { children: ReactNode }) {
  const palette = useNessiePalette()
  return (
    <View
      style={{
        padding: space.s8,
        gap: space.s6,
        borderRadius: radius.md,
        borderWidth: size.borderWidth,
        borderColor: palette.border,
        backgroundColor: palette.surface,
      }}
    >
      {props.children}
    </View>
  )
}

/**
 * Something the reader needs to know here, with what to do about it. Children are its actions.
 * `onDismiss` adds a close button for a notice that can be put away.
 */
export function NessieNotice(props: {
  message: string
  title?: string
  tone?: NessieTone
  onDismiss?: () => void
  children?: ReactNode
}) {
  const tone = props.tone ?? 'info'
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  return (
    <View
      accessibilityRole="alert"
      style={{
        padding: space.s12,
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space.s8,
        borderRadius: radius.lg,
        backgroundColor: toneSoft(palette, tone),
      }}
    >
      <NessieIcon name={toneIcon(tone)} tint={toneFill(palette, tone)} />
      <View style={{ flex: 1, gap: space.s4, alignItems: 'flex-start' }}>
        {props.title ? <NessieText variant="labelStrong">{props.title}</NessieText> : null}
        <NessieText variant="label">{props.message}</NessieText>
        {props.children}
      </View>
      {props.onDismiss ? (
        <NessiePressable
          feedback="fade"
          onPress={props.onDismiss}
          accessibilityLabel={strings.close}
          hitSlop={space.s12}
        >
          <NessieIcon name="close" size="sm" color="inkMuted" />
        </NessiePressable>
      ) : null}
    </View>
  )
}

/** A row that opens to show detail most readers skip. */
export function NessieDisclosure(props: {
  title: string
  detail?: string
  isExpanded: boolean
  onToggle: (expanded: boolean) => void
  children: ReactNode
}) {
  return (
    <View>
      <NessiePressable
        onPress={() => props.onToggle(!props.isExpanded)}
        accessibilityState={{ expanded: props.isExpanded }}
      >
        <NessieRowLayout
          trailing={<NessieIcon name={props.isExpanded ? 'chevronDown' : 'chevronRight'} size="sm" color="inkSubtle" />}
        >
          <View style={{ gap: space.s2 }}>
            <NessieText variant="body">{props.title}</NessieText>
            {props.detail ? (
              <NessieText variant="footnote" color="inkMuted">
                {props.detail}
              </NessieText>
            ) : null}
          </View>
        </NessieRowLayout>
      </NessiePressable>
      {props.isExpanded ? props.children : null}
    </View>
  )
}

/** One number a person watches, with what it counts and an optional line about how it is doing. */
export function NessieStatTile(props: { label: string; value: string; caption?: string; tone?: NessieTone }) {
  const palette = useNessiePalette()
  const tone = props.tone ?? 'neutral'
  return (
    <View
      accessible
      style={{
        flexGrow: 1,
        flexBasis: '45%',
        padding: space.s12,
        gap: space.s4,
        borderRadius: radius.lg,
        backgroundColor: palette.surfaceRaised,
      }}
    >
      <NessieText variant="caption" color="inkMuted">
        {props.label}
      </NessieText>
      <NessieText variant="title" numberOfLines={1} adjustsFontSizeToFit style={{ fontVariant: ['tabular-nums'] }}>
        {props.value}
      </NessieText>
      {props.caption ? (
        <NessieText variant="caption" tint={tone === 'neutral' ? palette.inkSubtle : toneText(palette, tone)}>
          {props.caption}
        </NessieText>
      ) : null}
    </View>
  )
}

/** Stat tiles two to a row. */
export function NessieStatGrid(props: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s8 }}>{props.children}</View>
}

/** Work of known length. `label` is spoken; show it in text beside the bar when the reader needs it too. */
export function NessieProgressBar(props: { value: number; label: string; tone?: NessieTone }) {
  const palette = useNessiePalette()
  const fraction = Math.min(Math.max(props.value, 0), 1)
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100) }}
      style={{
        height: space.s6,
        borderRadius: radius.full,
        overflow: 'hidden',
        backgroundColor: palette.surfacePressed,
      }}
    >
      <View
        style={{
          width: `${fraction * 100}%`,
          height: space.s6,
          borderRadius: radius.full,
          backgroundColor: toneFill(palette, props.tone ?? 'accent'),
        }}
      />
    </View>
  )
}

export type NessieStepState = 'done' | 'current' | 'pending' | 'failed'
/** One step of a `NessieStepList`. */
export type NessieStep = { id?: string; title: string; detail?: string; state: NessieStepState }

const stepIcons: Record<NessieStepState, { name: IconName; color: 'success' | 'accent' | 'inkSubtle' | 'danger' }> = {
  done: { name: 'checkCircle', color: 'success' },
  current: { name: 'radioOn', color: 'accent' },
  pending: { name: 'radioOff', color: 'inkSubtle' },
  failed: { name: 'error', color: 'danger' },
}

/** The steps of a setup or a run, in order, each saying where it stands. */
export function NessieStepList(props: { steps: NessieStep[] }) {
  const palette = useNessiePalette()
  return (
    <View>
      {props.steps.map((step, index) => (
        <View key={step.id ?? step.title} accessible style={{ flexDirection: 'row', gap: space.s12 }}>
          <View style={{ alignItems: 'center', gap: space.s2 }}>
            <NessieIcon name={stepIcons[step.state].name} size="lg" color={stepIcons[step.state].color} />
            {index < props.steps.length - 1 ? (
              <View style={{ flex: 1, width: space.s2, backgroundColor: palette.divider }} />
            ) : null}
          </View>
          <View style={{ flex: 1, gap: space.s2, paddingBottom: space.s16 }}>
            <NessieText
              variant={step.state === 'current' ? 'bodyStrong' : 'body'}
              color={step.state === 'pending' ? 'inkMuted' : 'ink'}
            >
              {step.title}
            </NessieText>
            {step.detail ? (
              <NessieText variant="footnote" color={step.state === 'failed' ? 'dangerText' : 'inkMuted'}>
                {step.detail}
              </NessieText>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  )
}

/** One event of an activity feed or a run: what happened, when, and optionally more under it. */
export function NessieTimelineItem(props: {
  title: string
  meta?: string
  tone?: NessieTone
  isLast?: boolean
  children?: ReactNode
}) {
  const palette = useNessiePalette()
  return (
    <View style={{ flexDirection: 'row', gap: space.s12 }}>
      <View style={{ width: size.iconMd, alignItems: 'center', gap: space.s4, paddingTop: space.s6 }}>
        <NessieDot tone={props.tone ?? 'neutral'} />
        {props.isLast ? null : <View style={{ flex: 1, width: size.borderWidth, backgroundColor: palette.divider }} />}
      </View>
      <View style={{ flex: 1, gap: space.s4, paddingBottom: space.s16, alignItems: 'flex-start' }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.s8, alignSelf: 'stretch' }}>
          <NessieText variant="label" style={{ flex: 1 }}>
            {props.title}
          </NessieText>
          {props.meta ? (
            <NessieText variant="caption" color="inkSubtle">
              {props.meta}
            </NessieText>
          ) : null}
        </View>
        {props.children}
      </View>
    </View>
  )
}

/** Text a machine reads: an identifier, a command, a log. `wraps: false` scrolls sideways instead. */
export function NessieCodeBlock(props: { text: string; wraps?: boolean }) {
  const palette = useNessiePalette()
  const code = (
    <NessieText variant="mono" selectable style={{ padding: space.s12 }}>
      {props.text}
    </NessieText>
  )
  return (
    <View style={{ borderRadius: radius.md, backgroundColor: palette.surfaceSunken }}>
      {props.wraps === false ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {code}
        </ScrollView>
      ) : (
        code
      )}
    </View>
  )
}

/** A file: attached to a message, to a ticket, or about to be sent. `progress` shows an upload. */
export function NessieAttachmentPill(props: {
  name: string
  detail?: string
  icon?: IconName
  progress?: number
  onPress?: () => void
  onRemove?: () => void
}) {
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const label = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s8 }}>
      <NessieIcon name={props.icon ?? 'file'} color="inkSubtle" />
      <View style={{ flexShrink: 1, gap: space.s2, minWidth: size.avatarXxl }}>
        <NessieText variant="labelStrong" numberOfLines={1} ellipsizeMode="middle">
          {props.name}
        </NessieText>
        {props.progress !== undefined ? (
          <NessieProgressBar value={props.progress} label={props.name} />
        ) : props.detail ? (
          <NessieText variant="caption" color="inkSubtle" numberOfLines={1}>
            {props.detail}
          </NessieText>
        ) : null}
      </View>
    </View>
  )
  return (
    <View
      style={{
        minHeight: size.touchTarget,
        paddingHorizontal: space.s12,
        paddingVertical: space.s6,
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        maxWidth: '100%',
        gap: space.s8,
        borderRadius: radius.md,
        borderWidth: size.borderWidth,
        borderColor: palette.border,
        backgroundColor: palette.surfaceRaised,
      }}
    >
      {props.onPress ? (
        <NessiePressable feedback="fade" onPress={props.onPress} style={{ flexShrink: 1 }}>
          {label}
        </NessiePressable>
      ) : (
        label
      )}
      {props.onRemove ? (
        <NessiePressable
          feedback="fade"
          onPress={props.onRemove}
          accessibilityLabel={strings.remove}
          hitSlop={space.s12}
        >
          <NessieIcon name="close" size="sm" color="inkMuted" />
        </NessiePressable>
      ) : null}
    </View>
  )
}
