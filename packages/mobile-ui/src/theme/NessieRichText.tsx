import { Text } from 'react-native'
import { NessieText } from './primitives'
import { useNessiePalette } from './theme'
import { typeScale } from './tokens.generated'
import type { TextStyleName } from './tokens.generated'

export type NessieRichRun = {
  text: string
  bold?: boolean
  italic?: boolean
  code?: boolean
  strike?: boolean
  target?: string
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
      {runs.map(({ text, bold, italic, code, strike, target }, index) => (
        <Text
          key={index}
          accessibilityRole={target === undefined ? undefined : 'link'}
          onPress={target === undefined ? undefined : () => onLink(target)}
          style={{
            color: target === undefined ? undefined : palette.link,
            fontWeight: bold ? 'bold' : undefined,
            fontStyle: italic ? 'italic' : undefined,
            fontFamily: code ? typeScale.mono.fontFamily : undefined,
            textDecorationLine: strike
              ? target === undefined ? 'line-through' : 'underline line-through'
              : target === undefined ? undefined : 'underline',
          }}
        >
          {text}
        </Text>
      ))}
    </NessieText>
  )
}
