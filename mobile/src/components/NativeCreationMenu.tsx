import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import FontAwesome6 from '@expo/vector-icons/FontAwesome6'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { BlurView } from 'expo-blur'

import { withOpacity } from '../lib/ipad-native-chrome'
import {
  NATIVE_CREATION_ACTION_SIZE,
  NATIVE_CREATION_GLYPH_SIZE,
  NATIVE_CREATION_OPTION_COLORS,
  nativeCreationMenuMetrics,
  shouldDismissNativeCreationMenu,
  visibleNativeCreationOptions,
  type NativeCreationLane,
  type NativeCreationOption,
} from '../lib/native-creation-menu'
import type { NativeCreationAction } from '../lib/native-shell-layout'
import { useNativeCopy } from '../i18n/native'

type NativeCreationMenuProps = {
  accentColor: string
  blurTarget: RefObject<View | null>
  dark: boolean
  dismissVersion: number
  lane: NativeCreationLane
  /** The admin said this person has a project to put a ticket in. */
  offersTicket: boolean
  obscured: boolean
  onAccentColor: string
  onOpen: () => void
  onSelect: (action: NativeCreationAction) => void
  sheetMutedText: string
  sheetSurface: string
  sheetText: string
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

/**
 * The creation control every native shell shows on its channels surface: a
 * compose button that morphs into the sheet's Message row as the sheet grows
 * out of it. One component, laid out inside whichever lane it is given, so an
 * iPhone's floating action and an iPad's list column cannot drift apart.
 */
export const NativeCreationMenu = ({
  accentColor,
  blurTarget,
  dark,
  dismissVersion,
  lane,
  offersTicket,
  obscured,
  onAccentColor,
  onOpen,
  onSelect,
  sheetMutedText,
  sheetSurface,
  sheetText,
}: NativeCreationMenuProps): React.JSX.Element => {
  const copy = useNativeCopy()
  const [open, setOpen] = useState(false)
  const progress = useRef(new Animated.Value(0)).current
  const visibility = useRef(new Animated.Value(obscured ? 0 : 1)).current
  useEffect(() => {
    const animation = Animated.timing(visibility, {
      duration: 180, easing: Easing.inOut(Easing.cubic),
      toValue: obscured ? 0 : 1, useNativeDriver: true,
    })
    animation.start()
    return () => animation.stop()
  }, [obscured, visibility])
  const dismissedVersion = useRef(dismissVersion)
  const { width: windowWidth } = useWindowDimensions()

  const openMenu = (): void => {
    onOpen()
    progress.stopAnimation()
    progress.setValue(0)
    setOpen(true)
    requestAnimationFrame(() => {
      Animated.timing(progress, {
        duration: 260,
        easing: Easing.out(Easing.cubic),
        toValue: 1,
        useNativeDriver: false,
      }).start()
    })
  }

  const closeMenu = useCallback((): void => {
    Animated.timing(progress, {
      duration: 180,
      easing: Easing.in(Easing.cubic),
      toValue: 0,
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (finished) setOpen(false)
    })
  }, [progress])

  useEffect(() => {
    const shouldClose = shouldDismissNativeCreationMenu({
      creationOpen: open,
      dismissVersion,
      previousDismissVersion: dismissedVersion.current,
    })
    dismissedVersion.current = dismissVersion
    if (shouldClose) closeMenu()
  }, [closeMenu, dismissVersion, open])

  const select = (action: NativeCreationAction): void => {
    progress.stopAnimation()
    progress.setValue(0)
    setOpen(false)
    onSelect(action)
  }

  const metrics = nativeCreationMenuMetrics(lane, windowWidth)
  const optionCopy: Record<NativeCreationOption['action'], {
    accessibilityLabel: string
    description: string
    title: string
  }> = {
    agent: {
      accessibilityLabel: copy.creation.createAgent,
      description: copy.creation.agentDescription,
      title: copy.creation.agent,
    },
    channel: {
      accessibilityLabel: copy.creation.createChannel,
      description: copy.creation.channelDescription,
      title: copy.creation.channel,
    },
    project: {
      accessibilityLabel: copy.creation.createProject,
      description: copy.creation.projectDescription,
      title: copy.creation.project,
    },
    ticket: {
      accessibilityLabel: copy.creation.createTicket,
      description: copy.creation.ticketDescription,
      title: copy.creation.ticket,
    },
  }
  const sheetAnimation = {
    opacity: progress,
    transform: [
      { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [116, 0] }) },
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [96, 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1] }) },
    ],
  }
  const optionsAnimation = {
    opacity: progress.interpolate({ inputRange: [0, 0.44, 1], outputRange: [0, 0, 1] }),
    transform: [
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [22, 0] }) },
    ],
  }

  return (
    <Animated.View accessibilityElementsHidden={obscured}
      importantForAccessibility={obscured ? 'no-hide-descendants' : 'auto'}
      pointerEvents={obscured ? 'none' : 'box-none'}
      style={[StyleSheet.absoluteFill, { opacity: visibility, zIndex: 40 }]}>
      <AnimatedPressable
        accessibilityLabel={open ? copy.creation.startDirectMessage : copy.creation.openMenu}
        accessibilityRole="button"
        hitSlop={8}
        onPress={() => {
          if (open) select('message')
          else openMenu()
        }}
        style={[
          styles.morphingMessageAction,
          {
            backgroundColor: accentColor,
            bottom: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [metrics.collapsedBottom, metrics.expandedBottom],
            }),
            borderRadius: progress.interpolate({ inputRange: [0, 1], outputRange: [31, 16] }),
            height: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [NATIVE_CREATION_ACTION_SIZE, 38],
            }),
            right: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [metrics.collapsedRight, metrics.expandedRight],
            }),
            width: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [NATIVE_CREATION_ACTION_SIZE, metrics.messageActionWidth],
            }),
          },
        ]}
      >
        <Animated.Text
          style={[
            styles.composeSymbol,
            {
              color: onAccentColor,
              opacity: progress.interpolate({ inputRange: [0, 0.52, 1], outputRange: [1, 0, 0] }),
            },
          ]}
        >
          +
        </Animated.Text>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.morphingMessageContent,
            { opacity: progress.interpolate({ inputRange: [0, 0.38, 1], outputRange: [0, 0, 1] }) },
          ]}
        >
          <MaterialIcons color={onAccentColor} name="edit" size={17} />
          <Text style={[styles.messageActionText, { color: onAccentColor }]}>{copy.creation.message}</Text>
        </Animated.View>
      </AnimatedPressable>
      {open ? (
        <>
          <Pressable
            accessibilityLabel={copy.creation.closeMenu}
            onPress={closeMenu}
            style={styles.createBackdrop}
          />
          <Animated.View
            accessibilityViewIsModal
            style={[
              styles.createSheet,
              {
                borderColor: withOpacity(sheetText, 0.16),
                bottom: metrics.sheetBottom,
                left: lane.left,
                right: lane.right,
              },
              sheetAnimation,
            ]}
          >
            <View pointerEvents="none" style={styles.createGlass}>
              <BlurView
                blurMethod="dimezisBlurViewSdk31Plus"
                blurTarget={blurTarget}
                intensity={70}
                style={StyleSheet.absoluteFill}
                tint={dark ? 'dark' : 'light'}
              />
              <View
                style={[
                  StyleSheet.absoluteFill,
                  { backgroundColor: withOpacity(sheetSurface, Platform.OS === 'android'
                    && Number(Platform.Version) < 31 ? 0.92 : 0.52) },
                ]}
              />
            </View>
            <Animated.View style={[styles.createOptions, optionsAnimation]}>
              {visibleNativeCreationOptions(offersTicket).map((option) => {
                const colors = NATIVE_CREATION_OPTION_COLORS[option.action]
                const { accessibilityLabel, description, title } = optionCopy[option.action]
                return (
                  <Pressable
                    accessibilityLabel={accessibilityLabel}
                    accessibilityRole="button"
                    key={option.action}
                    onPress={() => select(option.action)}
                    style={({ pressed }) => [
                      styles.createRow,
                      pressed ? { backgroundColor: withOpacity(sheetText, 0.07) } : null,
                    ]}
                  >
                    <View
                      style={[
                        styles.createIcon,
                        { backgroundColor: withOpacity(colors.wash, colors.washOpacity) },
                      ]}
                    >
                      <FontAwesome6
                        color={colors.glyph}
                        name={option.icon}
                        size={NATIVE_CREATION_GLYPH_SIZE}
                        solid
                      />
                    </View>
                    <View style={styles.createCopy}>
                      <Text style={[styles.createTitle, { color: sheetText }]}>{title}</Text>
                      <Text style={[styles.createDescription, { color: sheetMutedText }]}>
                        {description}
                      </Text>
                    </View>
                  </Pressable>
                )
              })}
            </Animated.View>
            <View style={styles.messageActionSlot} />
          </Animated.View>
        </>
      ) : null}
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  morphingMessageAction: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { height: 6, width: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    zIndex: 42,
  },
  morphingMessageContent: { alignItems: 'center', flexDirection: 'row', gap: 7, justifyContent: 'center' },
  composeSymbol: { fontSize: 38, fontWeight: '300', lineHeight: 42, position: 'absolute' },
  createBackdrop: { ...StyleSheet.absoluteFillObject, zIndex: 39 },
  createCopy: { flex: 1, gap: 1 },
  createDescription: { fontSize: 10, lineHeight: 13 },
  createIcon: { alignItems: 'center', borderRadius: 9, height: 38, justifyContent: 'center', width: 38 },
  createOptions: { gap: 8 },
  createRow: { alignItems: 'center', borderRadius: 9, flexDirection: 'row', gap: 9, minHeight: 58, padding: 7 },
  createGlass: { ...StyleSheet.absoluteFillObject, borderRadius: 17, overflow: 'hidden' },
  createSheet: {
    position: 'absolute',
    zIndex: 40,
    gap: 12,
    borderRadius: 18,
    borderWidth: 1,
    padding: 8,
    shadowColor: '#000',
    shadowOffset: { height: 10, width: 0 },
    shadowOpacity: 0.2,
    shadowRadius: 24,
  },
  createTitle: { fontSize: 14, fontWeight: '700', lineHeight: 17 },
  messageActionSlot: { height: 38 },
  messageActionText: { fontSize: 15, fontWeight: '700', lineHeight: 18 },
})
