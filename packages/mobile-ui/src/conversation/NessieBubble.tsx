import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { View } from 'react-native'
import { NessiePaletteProvider, useNessiePalette } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'

/**
 * The words of a message in a bubble as wide as they are, up to most of the column: the reader's own
 * on the accent, anybody else's on the raised surface. Cards and files stand outside it.
 */
export function NessieBubble(props: { isMine: boolean; children: ReactNode }) {
  const palette = useNessiePalette()
  const { isMine } = props
  // Every word and link inside is drawn from the palette, so on the accent they take its ink.
  const inside = useMemo(() => {
    if (!isMine) return palette
    const ink = palette.onAccent
    return { ...palette, ink, inkMuted: ink, inkSubtle: ink, link: ink }
  }, [palette, isMine])
  return (
    <View
      style={{
        maxWidth: '84%',
        alignSelf: isMine ? 'flex-end' : 'flex-start',
        paddingHorizontal: space.s16,
        paddingVertical: space.s8,
        borderRadius: radius.xl,
        backgroundColor: isMine ? palette.accent : palette.surfaceRaised,
      }}
    >
      <View style={{ maxWidth: size.readableWidth }}>
        <NessiePaletteProvider palette={inside}>{props.children}</NessiePaletteProvider>
      </View>
    </View>
  )
}
