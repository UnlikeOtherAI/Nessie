import { useState } from 'react'
import type { ReactNode } from 'react'
import { TextInput, View } from 'react-native'
import type { TextInputProps, ViewStyle } from 'react-native'
import type { IconName } from '../theme/icons.generated'
import { NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { useNessiePalette, useNessieStrings } from '../theme/theme'
import { opacity, radius, size, space, typeScale } from '../theme/tokens.generated'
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
        style={[typeScale.body, { flex: 1, paddingVertical: 0, color: palette.ink }]}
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
export function NessieTextArea(props: {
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
  const [focused, setFocused] = useState(false)
  const line = typeScale.body.lineHeight
  return (
    <View style={[fieldChrome(palette, { focused, hasError, disabled: props.disabled }), { alignItems: 'flex-start' }]}>
      <TextInput
        multiline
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
          typeScale.body,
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

/** The search field above a list. It filters as the person types; the list below shows the result. */
export function NessieSearchField(props: {
  value: string
  onChangeText: (value: string) => void
  /** With no placeholder it says “Search” in the host's language. */
  placeholder?: string
  onSubmit?: () => void
}) {
  const palette = useNessiePalette()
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
        style={[typeScale.body, { flex: 1, paddingVertical: space.s6, color: palette.ink }]}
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
