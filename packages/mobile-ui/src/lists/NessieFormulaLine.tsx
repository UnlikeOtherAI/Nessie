import { useEffect, useRef, useState } from 'react'
import { TextInput, View } from 'react-native'
import { NessieIconButton } from '../actions/NessieButton'
import { NessieDivider, NessieText } from '../theme/primitives'
import { useNessiePalette, useNessieType } from '../theme/theme'
import { size, space } from '../theme/tokens.generated'
import type { NessieSheetLabels } from './NessieSheetGrid'

/**
 * The line above a sheet: the name of the cell and what is in it. While it is being edited it also has the
 * buttons that confirm and cancel. `isEditing` puts the keyboard up and takes it down. With `canEdit` false the
 * content can be read and copied. `error` says under the line why the last content was refused.
 */
export function NessieFormulaLine(props: {
  cell: string
  value: string
  onChangeText: (value: string) => void
  isEditing: boolean
  onEditingChange: (editing: boolean) => void
  labels: NessieSheetLabels
  canEdit?: boolean
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const { cell, value, isEditing, labels, canEdit = true } = props
  const palette = useNessiePalette()
  const type = useNessieType()
  const field = useRef<TextInput>(null)
  const [isLong, setLong] = useState(false)
  useEffect(() => {
    if (isEditing) field.current?.focus()
    else field.current?.blur()
  }, [isEditing])
  return (
    <View style={{ backgroundColor: palette.surface, alignSelf: 'stretch' }}>
      <View style={{ minHeight: size.touchTarget, flexDirection: 'row', alignItems: 'center', gap: space.s8,
        paddingStart: space.s12, paddingEnd: isEditing ? space.s4 : space.s12 }}>
        <NessieText variant="captionStrong" color="inkMuted" numberOfLines={1}
          style={{ minWidth: size.sheetRowHeader }}>
          {cell}
        </NessieText>
        <View style={{ width: size.borderWidth, height: space.s24, backgroundColor: palette.divider }} />
        {canEdit ? (
          <TextInput ref={field} value={value} onChangeText={props.onChangeText}
            // A cell of several lines keeps them: there the return key adds one, and the button confirms.
            multiline={isLong} onFocus={() => { setLong(value.includes('\n')); props.onEditingChange(true) }}
            onSubmitEditing={isLong ? undefined : props.onConfirm} returnKeyType="done"
            autoCapitalize="none" autoCorrect={false} placeholder={labels.content}
            placeholderTextColor={palette.inkSubtle} selectionColor={palette.link} cursorColor={palette.link}
            accessibilityLabel={`${labels.content} ${cell}`}
            style={[type.mono, { flex: 1, minHeight: size.touchTarget, paddingVertical: 0, color: palette.ink }]} />
        ) : (
          <NessieText variant="mono" numberOfLines={1} selectable style={{ flex: 1 }}>{value}</NessieText>
        )}
        {isEditing ? <>
          <NessieIconButton icon="close" label={labels.cancel} size="compact" onPress={props.onCancel} />
          <NessieIconButton icon="check" label={labels.confirm} variant="filled" size="compact"
            onPress={props.onConfirm} />
        </> : null}
      </View>
      {props.error ? <View accessibilityLiveRegion="polite"
        style={{ paddingHorizontal: space.s12, paddingBottom: space.s8 }}>
        <NessieText variant="footnote" color="dangerText">{props.error}</NessieText>
      </View> : null}
      <NessieDivider />
    </View>
  )
}
