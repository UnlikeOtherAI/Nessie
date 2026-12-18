import type { ReactElement, ReactNode } from 'react'
import { ActivityIndicator, ScrollView, TextInput, View } from 'react-native'
import { NessieIconButton, NessieLink } from '../actions/NessieButton'
import { NessieMoreButton } from '../actions/NessieMenu'
import type { NessieMenuItem } from '../actions/NessieMenu'
import { NessieListRow } from '../lists/NessieListRow'
import { NessieAvatarStack, NessieBadge, NessiePill } from '../marks/NessiePill'
import type { NessieBarAction } from '../screens/NessieBars'
import { NessiePressable, NessieText } from '../theme/primitives'
import { useNessiePalette, useNessieStrings } from '../theme/theme'
import { opacity, radius, size, space, typeScale } from '../theme/tokens.generated'
import { conversationRowProps } from './conversationRow'
import type { NessieConversationRowProps } from './conversationRow'

/**
 * Opens one conversation. Supply a translated label for the source icon and for the current state.
 * `unreadLabel` is the translated phrase with the full count, even when the badge reads “99+”.
 */
export function NessieConversationRow(props: NessieConversationRowProps) {
  return <NessieListRow {...conversationRowProps(props)} />
}

/** One reaction under a message: the emoji, how many people chose it, and whether the reader did. */
export type NessieReaction = { emoji: string; count: number; isMine?: boolean }

/** A reaction and its count. Pressing adds or takes back the reader's own. */
export function NessieReactionChip(props: { reaction: NessieReaction; onPress: () => void }) {
  const palette = useNessiePalette()
  const { reaction } = props
  const mine = reaction.isMine ?? false
  return (
    <NessiePressable
      feedback="fade"
      onPress={props.onPress}
      accessibilityLabel={`${reaction.emoji} ${reaction.count}`}
      accessibilityState={{ selected: mine }}
      style={{ minHeight: size.controlCompact, justifyContent: 'center' }}
    >
      <View
        style={{
          minHeight: size.avatarSm,
          paddingHorizontal: space.s8,
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.s4,
          borderRadius: radius.full,
          borderWidth: size.borderWidth,
          borderColor: mine ? palette.link : 'transparent',
          backgroundColor: mine ? palette.accentSoft : palette.surfaceRaised,
        }}
      >
        <NessieText variant="label">{reaction.emoji}</NessieText>
        <NessieText
          variant="captionStrong"
          color={mine ? 'link' : 'inkMuted'}
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {String(reaction.count)}
        </NessieText>
      </View>
    </NessiePressable>
  )
}

/** Where a message stands on its way out. A failed one carries the sentence to show. */
export type NessieMessageState = { status: 'sent' | 'sending' } | { status: 'failed'; message: string }

/**
 * One message of a conversation: who said it, when, and what. Give `text` for plain prose, or
 * children for a card or media; everything around the body is the same everywhere.
 * `tag` marks the kind of author (“Agent”); `note` follows the time (“edited”). Both arrive translated.
 */
export function NessieMessageRow(props: {
  author: string
  time: string
  /** A `NessieAvatar`. */
  avatar: ReactElement
  text?: string
  tag?: string
  note?: string
  state?: NessieMessageState
  isHighlighted?: boolean
  reactions?: NessieReaction[]
  menu?: NessieMenuItem[][]
  onReact?: (reaction: NessieReaction) => void
  onRetry?: () => void
  children?: ReactNode
}) {
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const state = props.state ?? { status: 'sent' }
  const reactions = props.reactions ?? []
  return (
    <View
      style={{
        paddingHorizontal: space.s16,
        paddingVertical: space.s8,
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space.s12,
        opacity: state.status === 'sending' ? opacity.disabled : 1,
        backgroundColor: props.isHighlighted ? palette.accentSoft : 'transparent',
      }}
    >
      {props.avatar}
      <View style={{ flex: 1, gap: space.s4, alignItems: 'flex-start' }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s6 }}>
          <NessieText variant="labelStrong" numberOfLines={1}>
            {props.author}
          </NessieText>
          {props.tag ? <NessiePill text={props.tag} outlined /> : null}
          <NessieText variant="caption" color="inkSubtle">
            {props.time}
          </NessieText>
          {props.note ? (
            <NessieText variant="caption" color="inkSubtle">
              {props.note}
            </NessieText>
          ) : null}
        </View>
        {props.text ? (
          <NessieText variant="body" selectable>
            {props.text}
          </NessieText>
        ) : null}
        {props.children}
        {state.status === 'failed' ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s8 }}>
            <NessieText variant="caption" color="dangerText">
              {state.message}
            </NessieText>
            {props.onRetry ? <NessieLink title={strings.retry} onPress={props.onRetry} /> : null}
          </View>
        ) : null}
        {reactions.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s6 }}>
            {reactions.map((reaction) => (
              <NessieReactionChip key={reaction.emoji} reaction={reaction} onPress={() => props.onReact?.(reaction)} />
            ))}
          </ScrollView>
        ) : null}
      </View>
      {props.menu?.length ? <NessieMoreButton sections={props.menu} /> : null}
    </View>
  )
}

/** `day`: the start of a day. `unread`: where the reader left off. */
export type NessieTranscriptMark = 'day' | 'unread'

/** A rule across a conversation with a few words on it: “Today”, “New messages”. */
export function NessieTranscriptDivider(props: { label: string; mark?: NessieTranscriptMark }) {
  const palette = useNessiePalette()
  const unread = props.mark === 'unread'
  const line = { flex: 1, height: size.borderWidth, backgroundColor: unread ? palette.link : palette.divider } as const
  return (
    <View
      accessible
      accessibilityRole="header"
      style={{
        paddingHorizontal: space.s16,
        paddingVertical: space.s8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.s8,
      }}
    >
      <View style={line} />
      <NessieText variant="captionStrong" color={unread ? 'link' : 'inkSubtle'}>
        {props.label}
      </NessieText>
      <View style={line} />
    </View>
  )
}

/**
 * The line under a message that opens its replies: how many, who, and when the last one came.
 * `title` is the counted phrase (“3 replies”) and `detail` the last-reply time, both translated.
 */
export function NessieReplySummary(props: {
  title: string
  detail?: string
  unread?: number
  names?: string[]
  onPress: () => void
}) {
  return (
    <NessiePressable
      feedback="fade"
      onPress={props.onPress}
      style={{ minHeight: size.controlCompact, flexDirection: 'row', alignItems: 'center', gap: space.s8 }}
    >
      {props.names?.length ? <NessieAvatarStack names={props.names} size="xs" limit={3} /> : null}
      <NessieText variant="labelStrong" color="link">
        {props.title}
      </NessieText>
      {props.unread ? <NessieBadge count={props.unread} /> : null}
      {props.detail ? (
        <NessieText variant="caption" color="inkSubtle" numberOfLines={1}>
          {props.detail}
        </NessieText>
      ) : null}
    </NessiePressable>
  )
}

/**
 * Where a conversation is written: a growing text field with at most one action before it and the
 * send button after it. Attachments, notices and suggestions go in `accessory`, above the field.
 * Put it in a `NessieBottomBar`. `trailing` stands in for Send while there is nothing to send;
 * `canSend` overrides the rule that there has to be text, for a message that is only a file.
 * While `isBusy`, the draft stays visible and read-only.
 */
export function NessieComposer(props: {
  value: string
  onChangeText: (value: string) => void
  placeholder: string
  isBusy?: boolean
  canSend?: boolean
  leading?: NessieBarAction
  trailing?: NessieBarAction
  onSend: () => void
  accessory?: ReactNode
}) {
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const { leading, trailing, isBusy = false } = props
  const sendable = props.canSend ?? props.value.trim().length > 0
  const maxHeight = typeScale.body.lineHeight * 6 + space.s16
  return (
    <View style={{ gap: space.s6 }}>
      {props.accessory}
      <View
        style={{
          paddingHorizontal: space.s4,
          flexDirection: 'row',
          alignItems: 'flex-end',
          gap: space.s4,
          borderRadius: radius.xxl,
          backgroundColor: palette.surfaceRaised,
        }}
      >
        {leading ? (
          <NessieIconButton
            icon={leading.icon}
            label={leading.label}
            disabled={leading.disabled || isBusy}
            onPress={leading.onPress}
          />
        ) : null}
        <TextInput
          multiline
          value={props.value}
          editable={!isBusy}
          onChangeText={isBusy ? undefined : props.onChangeText}
          placeholder={props.placeholder}
          placeholderTextColor={palette.inkSubtle}
          selectionColor={palette.link}
          cursorColor={palette.link}
          accessibilityLabel={props.placeholder}
          style={[
            typeScale.body,
            {
              flex: 1,
              minHeight: size.touchTarget,
              maxHeight,
              paddingVertical: space.s12,
              paddingLeft: leading ? 0 : space.s12,
              color: palette.ink,
            },
          ]}
        />
        {isBusy ? (
          <View
            style={{
              width: size.touchTarget,
              height: size.touchTarget,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ActivityIndicator accessibilityLabel={strings.send} accessibilityRole="progressbar"
              accessibilityState={{ busy: true }} size="small" color={palette.inkSubtle} />
          </View>
        ) : !sendable && trailing ? (
          <NessieIconButton
            icon={trailing.icon}
            label={trailing.label}
            disabled={trailing.disabled}
            onPress={trailing.onPress}
          />
        ) : (
          <NessieIconButton
            icon="send"
            label={strings.send}
            variant="filled"
            disabled={!sendable}
            onPress={props.onSend}
          />
        )}
      </View>
    </View>
  )
}
