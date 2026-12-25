import type { ReactNode } from 'react'
import { ActivityIndicator, Image, View } from 'react-native'

import { NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { useNessiePalette, useNessieStrings } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'

/** What a tile has of its picture so far. */
export type NessiePictureState = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; uri: string }

/** Pictures to choose from, as many to a row as fit. Fill it with `NessiePictureTile`s. */
export function NessiePictureGrid(props: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s12 }}>{props.children}</View>
}

/** One picture of a grid with its name under it. A picture that could not be read can still be chosen by name. */
export function NessiePictureTile(props: {
  name: string
  picture: NessiePictureState
  isSelected?: boolean
  onPress: () => void
}) {
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const { picture } = props
  const state = picture.state === 'loading' ? strings.loading : picture.state === 'failed' ? strings.pictureFailed : ''
  return (
    <NessiePressable
      onPress={props.onPress}
      accessibilityRole="radio"
      accessibilityLabel={props.name}
      accessibilityValue={{ text: state }}
      accessibilityState={{ checked: props.isSelected ?? false }}
      style={{ width: size.pictureTile, gap: space.s4 }}
    >
      <View
        style={{
          aspectRatio: 4 / 3,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          borderRadius: radius.md,
          borderWidth: props.isSelected ? 2 : 1,
          borderColor: props.isSelected ? palette.accent : palette.border,
          backgroundColor: palette.surfaceSunken,
        }}
      >
        {picture.state === 'loading' ? <ActivityIndicator color={palette.inkSubtle} /> : null}
        {picture.state === 'failed' ? <NessieIcon name="warning" size="lg" color="inkSubtle" /> : null}
        {picture.state === 'ready' ? (
          <Image source={{ uri: picture.uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
        ) : null}
      </View>
      <NessieText variant="footnote" numberOfLines={2} align="center">
        {props.name}
      </NessieText>
    </NessiePressable>
  )
}
