import { Text, View } from 'react-native'
import type { TextStyle } from 'react-native'
import { richRunStyle } from '../theme/NessieRichText'
import { NessieText } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { space } from '../theme/tokens.generated'
import type { Palette } from '../theme/tokens.generated'
import { spokenTextDiff, textDiffLines } from './text-diff'
import type { NessieTextChange, NessieTextChangeKind, NessieTextDiffNames } from './text-diff'

const signs: Record<NessieTextChangeKind, string> = { same: '', removed: '−', added: '+', formatting: '~' }
const marked = ['removed', 'added', 'formatting'] as const

const tone = (kind: NessieTextChangeKind, palette: Palette): TextStyle => {
  if (kind === 'removed') return { color: palette.dangerText, backgroundColor: palette.dangerSoft }
  if (kind === 'added') return { color: palette.successText, backgroundColor: palette.successSoft }
  return kind === 'formatting' ? { color: palette.ink, backgroundColor: palette.accentSoft } : {}
}

/**
 * What changed between two versions of a text, as one text. Removed words have a minus sign and are struck
 * through, added words have a plus sign and are underlined, and words that only look different have a wave. The
 * host compares the versions and passes everything in reading order, line breaks included.
 */
export function NessieTextDiff({ changes, names }: {
  changes: readonly NessieTextChange[]
  names: NessieTextDiffNames
}) {
  const palette = useNessiePalette()
  const kinds = marked.filter(kind => changes.some(change => change.kind === kind))
  const sign = (kind: NessieTextChangeKind) => (
    <Text style={[tone(kind, palette), { fontWeight: 'bold' }]}>{signs[kind]}</Text>
  )
  return (
    <View style={{ gap: space.s4 }}>
      {kinds.length > 0 && (
        <NessieText variant="caption" color="inkMuted" accessibilityElementsHidden importantForAccessibility="no">
          {kinds.map((kind, index) => (
            <Text key={kind}>{index > 0 ? '   ' : ''}{sign(kind)}{`\u00A0${names[kind] ?? ''}`}</Text>
          ))}
        </NessieText>
      )}
      {textDiffLines(changes).map((parts, line) => (
        <NessieText key={line} selectable accessibilityLabel={spokenTextDiff(parts, names)}>
          {parts.map(({ kind, run, isSigned }, index) => {
            const drawn = {
              ...run, underline: run.underline || kind === 'added', strike: run.strike || kind === 'removed',
            }
            return (
              <Text key={index}>
                {isSigned && sign(kind)}
                <Text style={[richRunStyle(drawn, palette), tone(kind, palette)]}>{run.text}</Text>
              </Text>
            )
          })}
        </NessieText>
      ))}
    </View>
  )
}
