import { useState } from 'react'
import type { ReactNode } from 'react'
import { TextInput, View } from 'react-native'
import type { TextInputProps, ViewStyle } from 'react-native'
import type { IconName } from '../theme/icons.generated'
import { NessieDivider, NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { useNessiePalette, useNessieStrings, useNessieType } from '../theme/theme'
import { opacity, radius, size, space } from '../theme/tokens.generated'
import type { Palette } from '../theme/tokens.generated'

/** Internal: the frame every field shares — surface, border, and the focus and error states. */
export function fieldChrome(
  palette: Palette,
  state: { focused: boolean; hasError: boolean; disabled?: boolean },
): ViewStyle {
  const strong = state.focused || state.hasError
  return {
    minHeight: size.controlRegular,
    paddingHorizontal: space.s12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s8,
    borderRadius: radius.md,
    borderWidth: strong ? space.s2 : size.borderWidth,
    borderColor: state.hasError ? palette.danger : state.focused ? palette.accent : palette.border,
    backgroundColor: palette.surface,
    opacity: state.disabled ? opacity.disabled : 1,
  }
}

/**
 * A label above a control, with help below it or the error that replaces the help.
 * Every labelled control in a form sits in one of these.
 */
export function NessieFormField(props: {
  label: string
  isRequired?: boolean
  help?: string
  error?: string | null
  children: ReactNode
}) {
  const strings = useNessieStrings()
  return (
    <View style={{ gap: space.s6, alignSelf: 'stretch' }}>
      <View style={{ flexDirection: 'row', gap: space.s4 }}>
        <NessieText variant="footnote" color="inkMuted">
          {props.label}
        </NessieText>
        {props.isRequired ? (
          <NessieText variant="footnote" color="dangerText" accessibilityLabel={strings.required}>
            *
          </NessieText>
        ) : null}
      </View>
      {props.children}
      {props.error ? (
        <View style={{ flexDirection: 'row', gap: space.s4, alignItems: 'center' }} accessibilityLiveRegion="polite">
          <NessieIcon name="error" size="sm" color="dangerText" />
          <NessieText variant="footnote" color="dangerText" style={{ flex: 1 }}>
            {props.error}
          </NessieText>
        </View>
      ) : props.help ? (
        <NessieText variant="footnote" color="inkSubtle">
          {props.help}
        </NessieText>
      ) : null}
    </View>
  )
}

type InputPassThrough = Pick<
  TextInputProps,
  'keyboardType' | 'autoCapitalize' | 'autoComplete' | 'autoCorrect' | 'returnKeyType' | 'onSubmitEditing' | 'maxLength'
>

/** One line of text. `isSecure` hides what is typed and adds a show/hide button. */
export function NessieTextField(
  props: InputPassThrough & {
    placeholder: string
    value: string
    onChangeText: (value: string) => void
    icon?: IconName
    isSecure?: boolean
    hasError?: boolean
    disabled?: boolean
  },
) {
  const { placeholder, value, onChangeText, icon, isSecure = false, hasError = false, disabled, ...input } = props
  const palette = useNessiePalette()
  const type = useNessieType()
  const strings = useNessieStrings()
  const [focused, setFocused] = useState(false)
  const [revealed, setRevealed] = useState(false)
  return (
    <View style={fieldChrome(palette, { focused, hasError, disabled })}>
      {icon ? <NessieIcon name={icon} color="inkSubtle" /> : null}
      <TextInput
        {...input}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={palette.inkSubtle}
        selectionColor={palette.link}
        cursorColor={palette.link}
        editable={!disabled}
        secureTextEntry={isSecure && !revealed}
        accessibilityLabel={placeholder}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[type.body, { flex: 1, paddingVertical: 0, color: palette.ink }]}
      />
      {isSecure ? (
        <NessiePressable
          feedback="fade"
          onPress={() => setRevealed(!revealed)}
          accessibilityLabel={revealed ? strings.hide : strings.show}
          hitSlop={space.s12}
        >
          <NessieIcon name={revealed ? 'eyeOff' : 'eye'} color="inkSubtle" />
        </NessiePressable>
      ) : focused && value.length > 0 ? (
        <NessiePressable
          feedback="fade"
          onPress={() => onChangeText('')}
          accessibilityLabel={strings.clear}
          hitSlop={space.s12}
        >
          <NessieIcon name="closeCircle" color="inkSubtle" />
        </NessiePressable>
      ) : null}
    </View>
  )
}

/** Several lines of text that grow with what is written, between a least and a most number of lines. */
export function NessieTextArea(props: Pick<TextInputProps, 'autoCapitalize' | 'autoCorrect'> & {
  placeholder: string
  value: string
  onChangeText: (value: string) => void
  minLines?: number
  maxLines?: number
  hasError?: boolean
  disabled?: boolean
}) {
  const { minLines = 3, maxLines = 8, hasError = false } = props
  const palette = useNessiePalette()
  const type = useNessieType()
  const [focused, setFocused] = useState(false)
  const line = type.body.lineHeight
  return (
    <View style={[fieldChrome(palette, { focused, hasError, disabled: props.disabled }), { alignItems: 'flex-start' }]}>
      <TextInput
        multiline
        autoCapitalize={props.autoCapitalize}
        autoCorrect={props.autoCorrect}
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder}
        placeholderTextColor={palette.inkSubtle}
        selectionColor={palette.link}
        cursorColor={palette.link}
        editable={!props.disabled}
        accessibilityLabel={props.placeholder}
        textAlignVertical="top"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[
          type.body,
          {
            flex: 1,
            minHeight: line * minLines + space.s24,
            maxHeight: line * Math.max(minLines, maxLines) + space.s24,
            paddingVertical: space.s12,
            color: palette.ink,
          },
        ]}
      />
    </View>
  )
}

/**
 * One line of a letter's heading, or of any page that is edited in place: a muted label, then the
 * value, over a rule. It has no box and runs to the edges of the page. Give it a `value` to type, or
 * children for what stands after the label when it is not text to type: a fact, or a menu. Long text
 * wraps and the line grows; the keyboard's action key leaves it, so the value never holds a line break.
 */
export function NessieInlineField(
  props: Pick<TextInputProps, 'keyboardType' | 'autoCapitalize' | 'autoComplete' | 'autoCorrect'> & {
    label: string
    onFocusChange?: (focused: boolean) => void
    disabled?: boolean
  } & ({ value: string; onChangeText: (value: string) => void } | { children: ReactNode }),
) {
  const palette = useNessiePalette()
  const type = useNessieType()
  return (
    <View style={{ paddingHorizontal: space.s16 }}>
      <View style={{ minHeight: size.controlRegular, flexDirection: 'row', gap: space.s8 }}>
        <NessieText color="inkMuted" numberOfLines={1} style={{ paddingVertical: space.s12 }}>
          {props.label}
        </NessieText>
        {'value' in props ? (
          <TextInput
            multiline
            scrollEnabled={false}
            submitBehavior="blurAndSubmit"
            returnKeyType="next"
            value={props.value}
            onChangeText={(value) => props.onChangeText(value.replace(/[\r\n]+/g, ' '))}
            keyboardType={props.keyboardType}
            autoCapitalize={props.autoCapitalize}
            autoComplete={props.autoComplete}
            autoCorrect={props.autoCorrect}
            selectionColor={palette.link}
            cursorColor={palette.link}
            editable={!props.disabled}
            accessibilityLabel={props.label}
            onFocus={() => props.onFocusChange?.(true)}
            onBlur={() => props.onFocusChange?.(false)}
            // The space above and below the words is the field's own, so a tap there starts it too.
            style={[type.body, { flex: 1, padding: 0, paddingVertical: space.s12, color: palette.ink }]}
          />
        ) : (
          <View style={{ flex: 1, paddingVertical: space.s12 }}>{props.children}</View>
        )}
      </View>
      <NessieDivider />
    </View>
  )
}

/** The search field above a list. It filters as the person types; the list below shows the result. */
export function NessieSearchField(props: {
  value: string
  onChangeText: (value: string) => void
  /** With no placeholder it says “Search” in the host's language. */
  placeholder?: string
  onSubmit?: () => void
}) {
  const palette = useNessiePalette()
  const type = useNessieType()
  const strings = useNessieStrings()
  const placeholder = props.placeholder ?? strings.search
  return (
    <View
      style={{
        minHeight: size.controlCompact,
        paddingHorizontal: space.s12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.s8,
        borderRadius: radius.md,
        backgroundColor: palette.surfaceRaised,
      }}
    >
      <NessieIcon name="search" color="inkSubtle" />
      <TextInput
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={placeholder}
        placeholderTextColor={palette.inkSubtle}
        selectionColor={palette.link}
        cursorColor={palette.link}
        accessibilityLabel={placeholder}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        onSubmitEditing={props.onSubmit}
        style={[type.body, { flex: 1, paddingVertical: space.s6, color: palette.ink }]}
      />
      {props.value.length > 0 ? (
        <NessiePressable
          feedback="fade"
          onPress={() => props.onChangeText('')}
          accessibilityLabel={strings.clear}
          hitSlop={space.s12}
        >
          <NessieIcon name="closeCircle" color="inkSubtle" />
        </NessiePressable>
      ) : null}
    </View>
  )
}
