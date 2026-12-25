import { Text } from 'react-native'
import type { TextStyle } from 'react-native'
import { NessieText } from './primitives'
import { useNessiePalette } from './theme'
import { typeScale } from './tokens.generated'
import type { Palette, TextStyleName } from './tokens.generated'

export type NessieRichRun = {
  text: string
  bold?: boolean
  italic?: boolean
  code?: boolean
  strike?: boolean
  target?: string
  underline?: boolean
  /** Lifts a name out of its sentence, such as somebody who is mentioned. */
  isHighlighted?: boolean
}

/** Internal: how a run looks among the text around it. A link looks like one. */
export function richRunStyle(run: NessieRichRun, palette: Palette): TextStyle {
  const underline = run.underline || run.target !== undefined
  return {
    color: run.target === undefined && !run.isHighlighted ? undefined : palette.link,
    backgroundColor: run.isHighlighted ? palette.accentSoft : undefined,
    fontWeight: run.bold ? 'bold' : undefined,
    fontStyle: run.italic ? 'italic' : undefined,
    fontFamily: run.code ? typeScale.mono.fontFamily : undefined,
    textDecorationLine: run.strike
      ? underline ? 'underline line-through' : 'line-through'
      : underline ? 'underline' : undefined,
  }
}

/** The caller supplies validated destinations and handles navigation. */
export function NessieRichText({
  runs,
  variant = 'body',
  isHeading,
  selectable,
  onLink,
}: {
  runs: readonly NessieRichRun[]
  variant?: TextStyleName
  isHeading?: boolean
  selectable?: boolean
  onLink: (target: string) => void
}) {
  const palette = useNessiePalette()
  return (
    <NessieText variant={variant} selectable={selectable} accessibilityRole={isHeading ? 'header' : undefined}>
      {runs.map((run, index) => {
        const { target } = run
        return (
          <Text
            key={index}
            accessibilityRole={target === undefined ? undefined : 'link'}
            onPress={target === undefined ? undefined : () => onLink(target)}
            style={richRunStyle(run, palette)}
          >
            {run.text}
          </Text>
        )
      })}
    </NessieText>
  )
}
