import { Linking, View } from 'react-native'
import { NessieRichText } from '../../theme/NessieRichText'
import { icons } from '../../theme/icons.generated'
import type { IconName } from '../../theme/icons.generated'
import { NessiePill } from '../../marks/NessiePill'
import { NessieIcon, NessiePressable, NessieText, elevationStyle } from '../../theme/primitives'
import { NessieScope, useNessiePalette, useNessieTheme } from '../../theme/theme'
import type { NessieScopeName } from '../../theme/theme'
import { colorRoles, elevation, radius, size, space, typeScale } from '../../theme/tokens.generated'
import type { TextStyleName } from '../../theme/tokens.generated'
import { Flow, Specimen, noop } from '../furniture'

const textStyles = Object.keys(typeScale) as TextStyleName[]
const iconNames = Object.keys(icons) as IconName[]
const spacing = Object.entries(space).filter(([, value]) => value > 0)
const radii = Object.entries(radius).filter(([name]) => name !== 'full')
const elevations = Object.keys(elevation) as (keyof typeof elevation)[]
const scopes: NessieScopeName[] = ['content', 'navigation', 'bar']

/** A few views on a scope's own surface, to show what `NessieScope` changes. */
function ScopeSample(props: { name: string }) {
  const palette = useNessiePalette()
  return (
    <View
      style={{
        padding: space.s12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.s12,
        borderRadius: radius.md,
        borderWidth: size.borderWidth,
        borderColor: palette.border,
        backgroundColor: palette.surface,
      }}
    >
      <NessieIcon name="folder" size="lg" color="inkMuted" />
      <NessieText variant="bodyStrong" style={{ flex: 1 }}>
        {props.name}
      </NessieText>
      <NessiePill text="Active" tone="accent" />
    </View>
  )
}

function Swatches(props: { scope: NessieScopeName }) {
  const theme = useNessieTheme()
  const palette = theme[props.scope]
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s8 }}>
      {colorRoles.map((role) => (
        <View key={role} style={{ width: '31%', gap: space.s4 }}>
          <View
            style={{
              height: size.controlCompact,
              borderRadius: radius.md,
              borderWidth: size.borderWidth,
              borderColor: theme.content.border,
              backgroundColor: palette[role],
            }}
          />
          <NessieText variant="micro" color="inkMuted" numberOfLines={1}>
            {role}
          </NessieText>
        </View>
      ))}
    </View>
  )
}

export function FoundationsPage() {
  const theme = useNessieTheme()
  return (
    <>
      <Specimen name="useNessiePalette · content" note="The work surface. Read a role, never a hex value.">
        <Swatches scope="content" />
      </Specimen>
      <Specimen name="useNessiePalette · navigation" note="Menus and section lists.">
        <Swatches scope="navigation" />
      </Specimen>
      <Specimen name="useNessiePalette · bar" note="Top bars and tab bars.">
        <Swatches scope="bar" />
      </Specimen>
      <Specimen name="NessieText" note="variant and color. Sizes follow the reader’s text size.">
        {textStyles.map((style) => (
          <NessieText key={style} variant={style}>
            {`${style} · The quick brown fox`}
          </NessieText>
        ))}
      </Specimen>
      <Specimen name="NessieRichText">
        <RichTextSample />
      </Specimen>
      <Specimen name="space" note="Padding and gaps.">
        {spacing.map(([name, value]) => (
          <View key={name} style={{ flexDirection: 'row', alignItems: 'center', gap: space.s12 }}>
            <NessieText variant="mono" color="inkMuted" style={{ width: size.avatarLg }}>
              {name}
            </NessieText>
            <View style={{ width: value, height: space.s12, backgroundColor: theme.content.accent }} />
          </View>
        ))}
      </Specimen>
      <Specimen name="radius">
        <Flow>
          {radii.map(([name, value]) => (
            <View
              key={name}
              style={{
                width: size.fab,
                height: size.fab,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: value,
                backgroundColor: theme.content.surfaceRaised,
              }}
            >
              <NessieText variant="mono" color="inkMuted">
                {name}
              </NessieText>
            </View>
          ))}
        </Flow>
      </Specimen>
      <Specimen name="elevationStyle" note="Only things that float take a shadow.">
        <View style={{ flexDirection: 'row', gap: space.s24, paddingVertical: space.s12 }}>
          {elevations.map((name) => (
            <View
              key={name}
              style={[
                {
                  width: size.avatarXxl,
                  height: size.fab,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: radius.lg,
                  backgroundColor: theme.content.surface,
                },
                elevationStyle(name),
              ]}
            >
              <NessieText variant="caption" color="inkMuted">
                {name}
              </NessieText>
            </View>
          ))}
        </View>
      </Specimen>
      <Specimen name="NessieScope" note="The same views drawn with another scope’s palette.">
        {scopes.map((scope) => (
          <NessieScope key={scope} scope={scope}>
            <ScopeSample name={scope} />
          </NessieScope>
        ))}
      </Specimen>
      <Specimen name="NessiePressable" note="Press feedback for a tappable area that is not a NessieButton.">
        <NessiePressable onPress={noop} style={{ minHeight: size.rowMinHeight, justifyContent: 'center' }}>
          <NessieText>Highlights like a row</NessieText>
        </NessiePressable>
        <NessiePressable
          feedback="fade"
          onPress={noop}
          style={{ minHeight: size.touchTarget, justifyContent: 'center', alignSelf: 'flex-start' }}
        >
          <NessieText color="link">Fades like an icon or a link</NessieText>
        </NessiePressable>
      </Specimen>
      <Specimen name="NessieIcon" note={`${iconNames.length} names, each with a symbol on both platforms.`}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: space.s12 }}>
          {iconNames.map((name) => (
            <View key={name} style={{ width: '20%', alignItems: 'center', gap: space.s4 }}>
              <NessieIcon name={name} size="lg" />
              <NessieText variant="micro" color="inkSubtle" numberOfLines={1}>
                {name}
              </NessieText>
            </View>
          ))}
        </View>
      </Specimen>
    </>
  )
}

export function RichTextSample() {
  return (
    <NessieRichText
      runs={[
        { text: 'Open the ' },
        { text: 'example site', target: 'https://example.com' },
        { text: ' and review the ' },
        { text: 'draft', bold: true },
        { text: ' before running ' },
        { text: 'preview', code: true },
        { text: '.' },
      ]}
      onLink={(target) => { void Linking.openURL(target) }}
    />
  )
}
