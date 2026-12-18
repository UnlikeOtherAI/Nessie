import type { ReactNode } from 'react'
import { View } from 'react-native'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'
import { NessieText } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'

/** What an example screen is given: the way back to the gallery's index. */
export type ExampleProps = { onBack: () => void }

export const noop = (): void => {}

/** A labelled specimen on a component page: the name to type, a line on when to use it, and the thing itself. */
export function Specimen(props: {
  name: string
  note?: string
  /** Lets rows and bars run edge to edge, as they do in a screen. */
  bleeds?: boolean
  children: ReactNode
}) {
  return (
    <View style={{ gap: space.s8, paddingBottom: space.s8 }}>
      <View style={{ gap: space.s2, paddingHorizontal: space.s16 }}>
        <NessieText variant="mono" color="link">
          {props.name}
        </NessieText>
        {props.note ? (
          <NessieText variant="caption" color="inkSubtle">
            {props.note}
          </NessieText>
        ) : null}
      </View>
      <View style={{ gap: space.s8, paddingHorizontal: props.bleeds ? 0 : space.s16 }}>{props.children}</View>
    </View>
  )
}

/** A row of specimens that wraps onto more lines. */
export function Flow(props: { children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s8 }}>
      {props.children}
    </View>
  )
}

const noInsets = { top: 0, right: 0, bottom: 0, left: 0 }

/** Draws bars as they look away from the screen edges, so a page can show several. */
export function NoInsets(props: { children: ReactNode }) {
  return <SafeAreaInsetsContext.Provider value={noInsets}>{props.children}</SafeAreaInsetsContext.Provider>
}

/** A framed stand-in for a phone screen, so a bar or a sheet can be shown inside a component page. */
export function Frame(props: { height: number; children: ReactNode }) {
  const palette = useNessiePalette()
  return (
    <NoInsets>
      <View
        style={{
          height: props.height,
          borderRadius: radius.lg,
          borderWidth: size.borderWidth,
          borderColor: palette.border,
          backgroundColor: palette.surface,
          overflow: 'hidden',
        }}
      >
        {props.children}
      </View>
    </NoInsets>
  )
}

/** The words a framed stand-in shows where a screen's content would be. */
export function FramePlaceholder() {
  return (
    <View style={{ flex: 1, padding: space.s16 }}>
      <NessieText variant="label" color="inkSubtle">
        Screen content
      </NessieText>
    </View>
  )
}
