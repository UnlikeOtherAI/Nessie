import type { ReactNode } from 'react'
import { Image, ScrollView, View } from 'react-native'
import { NessieBrandMark } from './NessieBrandMark'
import type { NessieMarkName } from './NessieBrandMark'
import type { ImageSourcePropType } from 'react-native'
import type { IconName } from '../theme/icons.generated'
import { NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { toneFill, toneSoft, toneText, useNessiePalette, useNessieStrings } from '../theme/theme'
import type { NessieTone } from '../theme/theme'
import { opacity, personTones, radius, size, space } from '../theme/tokens.generated'
import type { PersonTone } from '../theme/tokens.generated'
import { avatarInitials, avatarTone } from './avatar'
import { NessieStageMark } from './NessieStageMark'
import type { NessieStage } from './NessieStageMark'

export { avatarInitials, avatarTone }

/** A stage's own `#rrggbb` as the tint behind its name. */
const stageSoft = (color: string | undefined) =>
  color?.length === 7 ? color + Math.round(opacity.tint * 255).toString(16).padStart(2, '0') : undefined

/** A status in a word. The tone carries the meaning; a screen never picks the colour itself. */
export function NessiePill(props: {
  text: string
  tone?: NessieTone
  icon?: IconName
  outlined?: boolean
  /** A stage's mark and its own colour. */
  stage?: NessieStage
}) {
  const { outlined = false, stage } = props
  const tone = stage?.tone ?? props.tone ?? 'neutral'
  const palette = useNessiePalette()
  const tint = stage?.color ?? toneText(palette, tone)
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        gap: space.s4,
        paddingHorizontal: space.s8,
        paddingVertical: space.s2,
        borderRadius: radius.full,
        borderWidth: outlined ? size.borderWidth : 0,
        borderColor: palette.border,
        backgroundColor: outlined ? 'transparent' : stageSoft(stage?.color) ?? toneSoft(palette, tone),
      }}
    >
      {props.icon ? <NessieIcon name={props.icon} size="sm" tint={tint} /> : null}
      {stage ? <NessieStageMark stage={stage} size="sm" /> : null}
      <NessieText variant="captionStrong" tint={tint}>
        {props.text}
      </NessieText>
    </View>
  )
}

/** A count on a tab, a row or an icon: unread, waiting, new. Counts above `limit` read as “99+”. */
export function NessieBadge(props: { count: number; tone?: NessieTone; limit?: number; accessibilityLabel?: string }) {
  const { count, tone = 'accent', limit = 99 } = props
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const neutral = tone === 'neutral'
  return (
    <View
      style={{
        minWidth: size.badge,
        height: size.badge,
        paddingHorizontal: space.s6,
        alignItems: 'center',
        justifyContent: 'center',
        alignSelf: 'flex-start',
        borderRadius: radius.full,
        backgroundColor: neutral ? palette.surfacePressed : toneFill(palette, tone),
      }}
    >
      <NessieText
        variant="micro"
        accessibilityLabel={props.accessibilityLabel}
        tint={neutral ? palette.ink : palette.onAccent}
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {count > limit ? strings.countOverflow.replace('%d', String(limit)) : String(count)}
      </NessieText>
    </View>
  )
}

/** A small filled circle: unread, presence, a live state. Give it a label when it is the only sign. */
export function NessieDot(props: { tone?: NessieTone; person?: PersonTone; label?: string }) {
  const palette = useNessiePalette()
  return (
    <View
      accessible={props.label !== undefined}
      accessibilityLabel={props.label}
      importantForAccessibility={props.label === undefined ? 'no' : 'yes'}
      style={{
        width: size.dot,
        height: size.dot,
        borderRadius: radius.full,
        backgroundColor: props.person ? personTones[props.person] : toneFill(palette, props.tone ?? 'accent'),
      }}
    />
  )
}

/**
 * A filter above a list (give `onPress`, `isSelected` and maybe a `count`), or a token in a field
 * (give `onRemove`, or nothing for a token that only shows).
 */
export function NessieChip(props: {
  title: string
  icon?: IconName
  isSelected?: boolean
  count?: number
  onPress?: () => void
  onRemove?: () => void
}) {
  const { isSelected = false } = props
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const tint = isSelected ? palette.link : palette.inkMuted
  const body = (
    <View
      style={{
        minHeight: size.controlCompact,
        paddingHorizontal: space.s12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.s4,
        borderRadius: radius.full,
        backgroundColor: isSelected ? palette.accentSoft : palette.surfaceRaised,
      }}
    >
      {props.icon ? <NessieIcon name={props.icon} size="sm" tint={tint} /> : null}
      <NessieText variant={isSelected ? 'labelStrong' : 'label'} tint={tint} numberOfLines={1}>
        {props.title}
      </NessieText>
      {props.count !== undefined ? (
        <NessieText variant="label" color="inkSubtle" style={{ fontVariant: ['tabular-nums'] }}>
          {String(props.count)}
        </NessieText>
      ) : null}
      {props.onRemove ? (
        <NessiePressable
          feedback="fade"
          onPress={props.onRemove}
          accessibilityLabel={strings.remove}
          hitSlop={space.s8}
        >
          <NessieIcon name="close" size="sm" tint={tint} />
        </NessiePressable>
      ) : null}
    </View>
  )
  if (!props.onPress) return body
  return (
    <NessiePressable
      feedback="fade"
      onPress={props.onPress}
      accessibilityState={{ selected: isSelected }}
      style={{ minHeight: size.touchTarget, justifyContent: 'center' }}
    >
      {body}
    </NessiePressable>
  )
}

/** A row of chips that scrolls sideways when it does not fit: filters above a list, tokens in a field. */
export function NessieChipStrip(props: { children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: space.s8, paddingHorizontal: space.s16, alignItems: 'center' }}
    >
      {props.children}
    </ScrollView>
  )
}

export type NessieAvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'xxl'
export type NessieAvatarShape = 'circle' | 'tile'
export type NessiePresence = 'online' | 'away' | 'unavailable' | 'offline'

const avatarPoints: Record<NessieAvatarSize, number> = {
  xs: size.avatarXs,
  sm: size.avatarSm,
  md: size.avatarMd,
  lg: size.avatarLg,
  xl: size.avatarXl,
  xxl: size.avatarXxl,
}

const presenceTone: Record<NessiePresence, NessieTone> = {
  online: 'success',
  away: 'warning',
  unavailable: 'danger',
  offline: 'neutral',
}

/**
 * The picture of a person, an agent, a team or a project. With no picture it shows initials or an
 * icon on a tint chosen from the name. The host loads the picture; the name is always spoken.
 */
export function NessieAvatar(props: {
  name: string
  image?: ImageSourcePropType
  icon?: IconName
  size?: NessieAvatarSize
  shape?: NessieAvatarShape
  presence?: NessiePresence
  /** The network or service somebody was reached through, on the corner where presence would be. */
  mark?: NessieMarkName
}) {
  const palette = useNessiePalette()
  const side = avatarPoints[props.size ?? 'md']
  const tone = avatarTone(props.name)
  const tint = toneText(palette, tone)
  const corner = props.shape === 'tile' ? side * 0.25 : radius.full
  const dot = Math.max(size.dot, side * 0.28)
  return (
    <View accessible accessibilityLabel={props.name} accessibilityRole="image" style={{ width: side, height: side }}>
      <View
        style={{
          width: side,
          height: side,
          borderRadius: corner,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: toneSoft(palette, tone),
        }}
      >
        {props.image ? (
          <Image source={props.image} style={{ width: side, height: side }} resizeMode="cover" />
        ) : props.icon ? (
          <NessieIcon
            name={props.icon}
            size={side >= size.avatarXl ? 'xl' : side >= size.avatarMd ? 'md' : 'sm'}
            tint={tint}
          />
        ) : (
          <NessieText
            tint={tint}
            allowFontScaling={false}
            style={{ fontSize: side * 0.4, lineHeight: side * 0.5, fontWeight: '600' }}
          >
            {avatarInitials(props.name)}
          </NessieText>
        )}
      </View>
      {props.presence ? (
        <View
          style={{
            position: 'absolute',
            right: -space.s2,
            bottom: -space.s2,
            width: dot,
            height: dot,
            borderRadius: radius.full,
            borderWidth: space.s2,
            borderColor: palette.surface,
            backgroundColor: toneFill(palette, presenceTone[props.presence]),
          }}
        />
      ) : props.mark ? (
        <View
          style={{
            position: 'absolute',
            right: -space.s4,
            bottom: -space.s4,
            padding: space.s2,
            borderRadius: radius.full,
            backgroundColor: palette.surface,
          }}
        >
          <NessieBrandMark name={props.mark} size="sm" />
        </View>
      ) : null}
    </View>
  )
}

/** Several people in the space of one: who is here, who is assigned. Shows the first few and counts the rest. */
export function NessieAvatarStack(props: { names: string[]; size?: NessieAvatarSize; limit?: number }) {
  const palette = useNessiePalette()
  const avatarSize = props.size ?? 'sm'
  const side = avatarPoints[avatarSize]
  const shown = props.names.slice(0, props.limit ?? 3)
  const rest = props.names.length - shown.length
  const ring = { borderRadius: radius.full, borderWidth: space.s2, borderColor: palette.surface } as const
  return (
    <View
      accessible
      accessibilityLabel={props.names.join(', ')}
      style={{ flexDirection: 'row', alignSelf: 'flex-start' }}
    >
      {shown.map((name, index) => (
        <View key={`${name}-${index}`} style={[ring, { marginStart: index === 0 ? 0 : -side * 0.2 }]}>
          <NessieAvatar name={name} size={avatarSize} />
        </View>
      ))}
      {rest > 0 ? (
        <View
          style={[
            ring,
            {
              minWidth: side + space.s4,
              height: side + space.s4,
              marginStart: -side * 0.2,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: palette.surfaceSunken,
            },
          ]}
        >
          <NessieText variant="micro" color="inkMuted">{`+${rest}`}</NessieText>
        </View>
      ) : null}
    </View>
  )
}
