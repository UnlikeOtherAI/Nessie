import { ScrollView, View } from 'react-native'
import type { IconName } from '../theme/icons.generated'
import { NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { useNessiePalette } from '../theme/theme'
import { radius, size } from '../theme/tokens.generated'

export type NessieFormatItem = {
  label: string
  icon?: IconName
  /** A format with no icon is written out: H2, H3. */
  title?: string
  /** The words chosen, or the caret, already have this format. */
  isActive?: boolean
  onPress: () => void
}

/**
 * A row of formatting buttons above the text they format. It scrolls sideways when it does not fit, and
 * pressing one leaves the caret where it is.
 */
export function NessieFormatBar({ items }: { items: readonly NessieFormatItem[] }) {
  const palette = useNessiePalette()
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      style={{ flexGrow: 0, flexShrink: 1 }}
    >
      {items.map(({ label, icon, title, isActive = false, onPress }) => {
        const tint = isActive ? palette.link : palette.ink
        return (
          <NessiePressable
            key={label}
            feedback="fade"
            accessibilityLabel={label}
            accessibilityState={{ selected: isActive }}
            onPress={onPress}
            style={{
              minHeight: size.touchTarget, minWidth: size.touchTarget, alignItems: 'center', justifyContent: 'center',
            }}
          >
            <View
              style={{
                width: size.controlCompact, height: size.controlCompact, borderRadius: radius.full,
                alignItems: 'center', justifyContent: 'center',
                backgroundColor: isActive ? palette.accentSoft : 'transparent',
              }}
            >
              {icon
                ? <NessieIcon name={icon} tint={tint} />
                : <NessieText variant="bodyStrong" tint={tint}>{title}</NessieText>}
            </View>
          </NessiePressable>
        )
      })}
    </ScrollView>
  )
}
