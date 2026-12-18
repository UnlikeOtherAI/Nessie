import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { NessieButton, NessieIconButton } from '../actions/NessieButton'
import type { NessieMenuItem } from '../actions/NessieMenu'
import { NessieSearchField } from '../inputs/NessieTextField'
import type { NessieOption } from '../inputs/NessieSelect'
import { NessieChoiceRow, NessieListRow } from '../lists/NessieListRow'
import { NessieSection } from '../lists/NessieSection'
import { NessieEmptyState } from '../states/NessieStates'
import { NessieDivider, NessieText, elevationStyle } from '../theme/primitives'
import { useNessiePalette, useNessieStrings } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'

/** `medium`: as tall as its content, up to most of the screen. `large`: the whole screen, for a form or a long list. */
export type NessieSheetSize = 'medium' | 'large'

/**
 * The action in the header of a sheet that finishes it: “Add”, “Send”. A sheet that only shows or
 * picks something has none, and closes with Close.
 */
export type NessieSheetAction = { title: string; disabled?: boolean; isLoading?: boolean; onPress: () => void }

/**
 * The inside of a sheet: a header with its title and the way out, the content, and nothing else.
 * With a `confirm` action the leading button says Cancel; without one the trailing button says Close.
 */
export function NessieSheetScaffold(props: {
  title: string
  subtitle?: string
  scrolls?: boolean
  confirm?: NessieSheetAction
  onClose: () => void
  children: ReactNode
}) {
  const { confirm, scrolls = true } = props
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  return (
    <View style={{ flexShrink: 1, backgroundColor: palette.surface }}>
      <View
        style={{
          height: size.sheetHeaderHeight,
          paddingLeft: confirm ? space.s8 : space.s16,
          paddingRight: space.s8,
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.s8,
        }}
      >
        {confirm ? (
          <NessieButton title={strings.cancel} variant="plain" size="compact" onPress={props.onClose} />
        ) : null}
        <View style={{ flex: 1, alignItems: confirm ? 'center' : 'flex-start' }}>
          <NessieText variant="heading" numberOfLines={1} accessibilityRole="header">
            {props.title}
          </NessieText>
          {props.subtitle ? (
            <NessieText variant="caption" color="inkMuted" numberOfLines={1}>
              {props.subtitle}
            </NessieText>
          ) : null}
        </View>
        {confirm ? (
          <NessieButton
            title={confirm.title}
            variant="plain"
            size="compact"
            isLoading={confirm.isLoading}
            disabled={confirm.disabled}
            onPress={confirm.onPress}
          />
        ) : (
          <NessieIconButton
            icon="close"
            label={strings.close}
            variant="tinted"
            size="compact"
            onPress={props.onClose}
          />
        )}
      </View>
      <NessieDivider />
      {scrolls ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingVertical: space.s16, alignItems: 'center' }}
        >
          <View style={{ width: '100%', maxWidth: size.readableWidth, gap: space.s16 }}>{props.children}</View>
        </ScrollView>
      ) : (
        <View style={{ flexShrink: 1 }}>{props.children}</View>
      )}
    </View>
  )
}

/**
 * A sheet over the screen for a short task that returns here: pick, add, confirm, read.
 * Anything a person may want to link to, or come back to, is a screen instead.
 */
export function NessieSheet(props: {
  title: string
  isPresented: boolean
  onClose: () => void
  subtitle?: string
  size?: NessieSheetSize
  scrolls?: boolean
  confirm?: NessieSheetAction
  children: ReactNode
}) {
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const insets = useSafeAreaInsets()
  const window = useWindowDimensions()
  const large = props.size === 'large'
  const busy = props.confirm?.isLoading ?? false
  const close = busy ? undefined : props.onClose
  return (
    <Modal transparent visible={props.isPresented} animationType="slide" onRequestClose={close} statusBarTranslucent>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, justifyContent: 'flex-end' }}
      >
        <Pressable
          onPress={close}
          accessibilityLabel={strings.close}
          accessibilityRole="button"
          style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: palette.scrim }}
        />
        <View
          accessibilityViewIsModal
          style={[
            {
              height: large ? window.height - insets.top - space.s12 : undefined,
              maxHeight: window.height - insets.top - space.s12,
              paddingBottom: insets.bottom,
              borderTopLeftRadius: radius.xl,
              borderTopRightRadius: radius.xl,
              overflow: 'hidden',
              backgroundColor: palette.surface,
            },
            elevationStyle('modal'),
          ]}
        >
          <NessieSheetScaffold
            title={props.title}
            subtitle={props.subtitle}
            scrolls={props.scrolls}
            confirm={props.confirm}
            onClose={props.onClose}
          >
            {props.children}
          </NessieSheetScaffold>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

type SelectSheetBase<Value extends string | number> = {
  title: string
  isPresented: boolean
  onClose: () => void
  options: NessieOption<Value>[]
  /** What the list says when the search matches nothing. */
  emptyTitle: string
}

/**
 * Picks from a long list in a sheet, with search past eight choices. With `value` it picks one and
 * closes; with `values` it picks any number and closes with Done. For a handful of fixed choices
 * use `NessieSelect`.
 */
export function NessieSelectSheet<Value extends string | number>(
  props: SelectSheetBase<Value> &
    (
      | { value: Value | null; onChange: (value: Value) => void; values?: undefined }
      | { values: Value[]; onChangeValues: (values: Value[]) => void; value?: undefined }
    ),
) {
  const strings = useNessieStrings()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLocaleLowerCase()
  const matches = needle
    ? props.options.filter(
        (option) =>
          option.title.toLocaleLowerCase().includes(needle) ||
          (option.detail ?? '').toLocaleLowerCase().includes(needle),
      )
    : props.options
  const multiple = props.values !== undefined
  const isSelected = (value: Value) =>
    props.values !== undefined ? props.values.includes(value) : props.value === value
  const toggle = (value: Value) => {
    if (props.values !== undefined) {
      props.onChangeValues(
        props.values.includes(value) ? props.values.filter((item) => item !== value) : [...props.values, value],
      )
    } else {
      props.onChange(value)
      props.onClose()
    }
  }
  return (
    <NessieSheet
      title={props.title}
      isPresented={props.isPresented}
      onClose={props.onClose}
      scrolls={false}
      confirm={multiple ? { title: strings.done, onPress: props.onClose } : undefined}
    >
      {props.options.length > 8 ? (
        <View style={{ paddingHorizontal: space.s16, paddingVertical: space.s8 }}>
          <NessieSearchField value={query} onChangeText={setQuery} />
        </View>
      ) : null}
      {matches.length === 0 ? (
        <NessieEmptyState title={props.emptyTitle} icon="search" />
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <NessieSection style="plain">
            {matches.map((option) => (
              <NessieChoiceRow
                key={String(option.value)}
                title={option.title}
                detail={option.detail}
                kind={multiple ? 'multiple' : 'single'}
                isSelected={isSelected(option.value)}
                onPress={() => toggle(option.value)}
              />
            ))}
          </NessieSection>
        </ScrollView>
      )}
    </NessieSheet>
  )
}

/** A few ways to go on from one tap, as a short sheet of rows. */
export function NessieActions(props: {
  title: string
  isPresented: boolean
  onClose: () => void
  items: NessieMenuItem[]
}) {
  return (
    <NessieSheet title={props.title} isPresented={props.isPresented} onClose={props.onClose} scrolls={false}>
      <NessieSection style="plain">
        {props.items.map((item) => (
          <NessieListRow
            key={item.id ?? item.title}
            title={item.title}
            leading={item.icon ? { kind: 'icon', name: item.icon } : undefined}
            destructive={item.destructive}
            onPress={
              item.disabled
                ? undefined
                : () => {
                    props.onClose()
                    item.onPress()
                  }
            }
          />
        ))}
      </NessieSection>
    </NessieSheet>
  )
}

/**
 * Asks before something that cannot be taken back, in the system's dialog. The confirming button
 * names the act (“Delete ticket”), never “OK”.
 */
export function nessieConfirm(options: {
  title: string
  message?: string
  confirmTitle: string
  cancelTitle: string
  destructive?: boolean
  onConfirm: () => void
}): void {
  Alert.alert(
    options.title,
    options.message,
    [
      { text: options.cancelTitle, style: 'cancel' },
      {
        text: options.confirmTitle,
        style: options.destructive === false ? 'default' : 'destructive',
        onPress: options.onConfirm,
      },
    ],
    { cancelable: true },
  )
}
