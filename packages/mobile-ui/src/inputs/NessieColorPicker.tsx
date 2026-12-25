import { useEffect, useState } from 'react'
import { I18nManager, TextInput, View } from 'react-native'
import { NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { useNessiePalette, useNessieStrings, useNessieType } from '../theme/theme'
import { opacity, radius, size, space } from '../theme/tokens.generated'
import { contrastRatio, hexOfHsl, hslOfHex, normaliseHex } from './color-math'
import { fieldChrome } from './NessieTextField'

/** A colour offered by name. The name is what a screen reader says for it. */
export type NessieSwatch = { value: string; name: string }

/** A pair worth checking: what the chosen colour is read against, and what that pair is. */
export type NessieContrastCheck = { label: string; against: string }

/**
 * One colour: swatches to tap, hue, saturation and lightness to drag, and a hex field for the value a brand
 * guide gives. `onChange` only ever gets a lower-case `#rrggbb`; what is typed counts when it is submitted or
 * the field is left, and anything that is not a colour says so.
 */
export function NessieColorPicker({
  label, value, onChange, swatches = [], checks = [], disabled = false,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  swatches?: NessieSwatch[]
  checks?: NessieContrastCheck[]
  disabled?: boolean
}) {
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const type = useNessieType()
  const current = normaliseHex(value) ?? '#000000'
  const [draft, setDraft] = useState(current)
  const [sliders, setSliders] = useState(() => hslOfHex(current))
  const [refused, setRefused] = useState(false)
  const [focused, setFocused] = useState(false)

  // The field and the sliders follow the colour, except where they already describe it: a grey keeps its hue.
  useEffect(() => {
    setDraft(current)
    setRefused(false)
    setSliders((now) => (hexOfHsl(now) === current ? now : hslOfHex(current)))
  }, [current])

  const commit = () => {
    setFocused(false)
    if (draft === current) return
    const typed = normaliseHex(draft)
    setRefused(!typed)
    if (!typed) return
    setDraft(typed)
    onChange(typed)
  }

  const channel = (title: string, key: 'hue' | 'saturation' | 'lightness', limit: number) => (
    <ChannelSlider
      title={title}
      label={`${label}, ${title}`}
      value={sliders[key]}
      limit={limit}
      disabled={disabled}
      onSlide={(next) => setSliders((now) => ({ ...now, [key]: next }))}
      onRelease={(next) => onChange(hexOfHsl({ ...sliders, [key]: next }))}
    />
  )

  const disc = (colour: string, side: number) => (
    <View
      style={{
        width: side, height: side, borderRadius: radius.full,
        backgroundColor: colour, borderWidth: size.borderWidth, borderColor: palette.border,
      }}
    />
  )

  return (
    <View style={{ gap: space.s12, opacity: disabled ? opacity.disabled : 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s12 }}>
        {disc(hexOfHsl(sliders), size.controlRegular)}
        <View style={[fieldChrome(palette, { focused, hasError: refused, disabled }), { flex: 1 }]}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="#rrggbb"
            placeholderTextColor={palette.inkSubtle}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={7}
            editable={!disabled}
            accessibilityLabel={`${label}, ${strings.hexColour}`}
            onFocus={() => setFocused(true)}
            onBlur={commit}
            style={[type.mono, { flex: 1, paddingVertical: 0, color: palette.ink }]}
          />
        </View>
      </View>
      {refused ? <NessieText variant="footnote" color="dangerText">{strings.invalidColour}</NessieText> : null}
      {swatches.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s4 }}>
          {swatches.map((swatch) => {
            const chosen = normaliseHex(swatch.value) === current
            return (
              <NessiePressable
                key={swatch.value}
                feedback="fade"
                disabled={disabled}
                onPress={() => onChange(normaliseHex(swatch.value) ?? current)}
                accessibilityLabel={swatch.name}
                accessibilityState={{ selected: chosen }}
                style={{ width: size.touchTarget, height: size.touchTarget, alignItems: 'center', justifyContent: 'center' }}
              >
                <View
                  style={{
                    padding: space.s2, borderRadius: radius.full,
                    borderWidth: space.s2, borderColor: chosen ? palette.ink : 'transparent',
                  }}
                >
                  {disc(swatch.value, size.controlCompact)}
                </View>
              </NessiePressable>
            )
          })}
        </View>
      ) : null}
      {channel(strings.hue, 'hue', 360)}
      {channel(strings.saturation, 'saturation', 1)}
      {channel(strings.lightness, 'lightness', 1)}
      {checks.map((check) => {
        const ratio = contrastRatio(current, check.against)
        const low = ratio < 4.5
        return (
          <View key={check.label} accessible style={{ flexDirection: 'row', alignItems: 'center', gap: space.s8 }}>
            <NessieIcon name={low ? 'warning' : 'checkCircle'} size="sm" color={low ? 'warningText' : 'successText'} />
            <NessieText variant="footnote" color="inkMuted">{`${check.label} · ${ratio.toFixed(1)}:1`}</NessieText>
          </View>
        )
      })}
    </View>
  )
}

/** A track that is tapped or dragged, and stepped by a screen reader. React Native has no slider of its own. */
function ChannelSlider({ title, label, value, limit, disabled, onSlide, onRelease }: {
  title: string
  label: string
  value: number
  limit: number
  disabled: boolean
  onSlide: (value: number) => void
  onRelease: (value: number) => void
}) {
  const palette = useNessiePalette()
  const [width, setWidth] = useState(0)
  const share = value / limit
  const at = (x: number) => {
    const along = Math.min(1, Math.max(0, width > 0 ? x / width : 0))
    return (I18nManager.isRTL ? 1 - along : along) * limit
  }
  const step = (by: number) => {
    const next = Math.min(limit, Math.max(0, value + by * (limit / 20)))
    onSlide(next)
    onRelease(next)
  }
  return (
    <View style={{ gap: space.s2 }}>
      <NessieText variant="footnote" color="inkMuted">{title}</NessieText>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: String(Math.round(value * (limit > 1 ? 1 : 100))) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) => step(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => !disabled}
        onMoveShouldSetResponder={() => !disabled}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(event) => onSlide(at(event.nativeEvent.locationX))}
        onResponderMove={(event) => onSlide(at(event.nativeEvent.locationX))}
        onResponderRelease={(event) => onRelease(at(event.nativeEvent.locationX))}
        style={{ height: size.touchTarget, justifyContent: 'center' }}
      >
        <View pointerEvents="none" style={{ height: space.s4, borderRadius: radius.full, backgroundColor: palette.border }}>
          <View style={{ width: `${share * 100}%`, height: space.s4, borderRadius: radius.full, backgroundColor: palette.accent }} />
        </View>
      </View>
    </View>
  )
}
