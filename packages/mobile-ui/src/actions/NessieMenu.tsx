import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Modal, Pressable, ScrollView, View, useWindowDimensions } from 'react-native'
import type { IconName } from '../theme/icons.generated'
import { NessieDivider, NessieIcon, NessiePressable, NessieText, elevationStyle } from '../theme/primitives'
import { useNessiePalette, useNessieStrings } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'

/** One choice in a menu. */
export type NessieMenuItem = {
  id?: string
  title: string
  icon?: IconName
  destructive?: boolean
  disabled?: boolean
  /** Marks the current choice of a menu that picks one of several. */
  selected?: boolean
  onPress: () => void
}

type Anchor = { x: number; y: number; width: number; height: number }

const menuWidth = 240

/** Internal: the floating list a menu or a select opens next to the thing that was pressed. */
export function NessieMenuPopover(props: {
  anchor: Anchor | null
  sections: NessieMenuItem[][]
  onClose: () => void
}) {
  const { anchor, sections, onClose } = props
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const window = useWindowDimensions()
  if (!anchor) return null
  const rows = sections.reduce((count, items) => count + items.length, 0)
  const height = Math.min(rows * size.touchTarget + (sections.length - 1) * space.s8, window.height * 0.6)
  const below = anchor.y + anchor.height + space.s4
  const fitsBelow = below + height < window.height - space.s24
  const left = Math.max(space.s8, Math.min(anchor.x + anchor.width - menuWidth, window.width - menuWidth - space.s8))
  const alignLeft = anchor.x + anchor.width / 2 < window.width / 2
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel={strings.close} accessibilityRole="button">
        <View
          accessibilityRole="menu"
          style={[
            {
              position: 'absolute',
              width: menuWidth,
              maxHeight: height,
              left: alignLeft ? Math.max(space.s8, anchor.x) : left,
              top: fitsBelow ? below : undefined,
              bottom: fitsBelow ? undefined : window.height - anchor.y + space.s4,
              borderRadius: radius.lg,
              borderWidth: size.borderWidth,
              borderColor: palette.border,
              backgroundColor: palette.surface,
              overflow: 'hidden',
            },
            elevationStyle('floating'),
          ]}
        >
          <ScrollView bounces={false}>
            {sections.map((items, index) => (
              <View key={index}>
                {index > 0 ? <NessieDivider /> : null}
                {items.map((item) => {
                  const tint = item.destructive ? palette.dangerText : palette.ink
                  const icon = item.selected ? 'check' : item.icon
                  return (
                    <NessiePressable
                      key={item.id ?? item.title}
                      accessibilityRole="menuitem"
                      accessibilityState={{ selected: item.selected, disabled: item.disabled }}
                      disabled={item.disabled}
                      onPress={() => {
                        onClose()
                        item.onPress()
                      }}
                      style={{
                        minHeight: size.touchTarget,
                        paddingHorizontal: space.s16,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: space.s12,
                      }}
                    >
                      <NessieText variant="body" tint={tint} style={{ flex: 1 }}>
                        {item.title}
                      </NessieText>
                      {icon ? <NessieIcon name={icon} size="md" tint={tint} /> : null}
                    </NessiePressable>
                  )
                })}
              </View>
            ))}
          </ScrollView>
        </View>
      </Pressable>
    </Modal>
  )
}

/** Internal: remembers where the thing that opens a popover is on screen. */
export function useAnchor() {
  const ref = useRef<View>(null)
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const open = () => ref.current?.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }))
  const close = () => setAnchor(null)
  return { ref, anchor, open, close }
}

/** A menu opened from any label. Sections are separated by a rule; destructive items go last. */
export function NessieMenu(props: {
  sections: NessieMenuItem[][]
  /** Spoken name of the thing that opens the menu. */
  label: string
  children: ReactNode
}) {
  const { ref, anchor, open, close } = useAnchor()
  return (
    <>
      <View ref={ref} collapsable={false} style={{ alignSelf: 'flex-start' }}>
        <NessiePressable feedback="fade" onPress={open} accessibilityLabel={props.label}>
          <View pointerEvents="none">{props.children}</View>
        </NessiePressable>
      </View>
      <NessieMenuPopover anchor={anchor} sections={props.sections} onClose={close} />
    </>
  )
}

/** The “More” button of a bar or a row: the actions that did not fit. */
export function NessieMoreButton(props: { sections: NessieMenuItem[][] }) {
  const strings = useNessieStrings()
  return (
    <NessieMenu sections={props.sections} label={strings.more}>
      <View
        style={{
          minWidth: size.touchTarget,
          minHeight: size.touchTarget,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <NessieIcon name="more" size="lg" />
      </View>
    </NessieMenu>
  )
}
