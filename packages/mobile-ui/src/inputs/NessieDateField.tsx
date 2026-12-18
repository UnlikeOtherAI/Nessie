import { useState } from 'react'
import { Modal, Pressable, View } from 'react-native'
import { NessieButton, NessieIconButton } from '../actions/NessieButton'
import { NessiePressable, NessieText, elevationStyle } from '../theme/primitives'
import { useNessiePalette, useNessieStrings } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'
import { monthGrid } from './calendar'
import { NessieStepper } from './NessieSelect'

export type NessieDateMode = 'date' | 'time' | 'dateTime'

function formatValue(value: Date, mode: NessieDateMode, locale?: string): string {
  const date = value.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
  const time = value.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  return mode === 'date' ? date : mode === 'time' ? time : `${date}, ${time}`
}

/**
 * A date, a time, or both. The value is shown beside its label; pressing it opens a calendar.
 * `hourLabel` and `minuteLabel` are spoken names for the two time steppers.
 */
export function NessieDateField(props: {
  label: string
  value: Date
  onChange: (value: Date) => void
  mode?: NessieDateMode
  min?: Date
  max?: Date
  locale?: string
  weekStartsOn?: 0 | 1
  hourLabel?: string
  minuteLabel?: string
}) {
  const { label, value, onChange, mode = 'date', min, max, locale, weekStartsOn = 1 } = props
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  const [draft, setDraft] = useState<Date | null>(null)
  const shown = draft ?? value
  const year = shown.getFullYear()
  const month = shown.getMonth()
  const allowed = (date: Date) => (!min || date >= min) && (!max || date <= max)
  const change = (patch: (date: Date) => void) => {
    const next = new Date(shown)
    patch(next)
    setDraft(next)
  }
  const weekdays = Array.from({ length: 7 }, (_, index) =>
    new Date(2024, 0, 7 + weekStartsOn + index).toLocaleDateString(locale, { weekday: 'narrow' }),
  )
  return (
    <View style={{ minHeight: size.rowMinHeight, flexDirection: 'row', alignItems: 'center', gap: space.s12 }}>
      <NessieText variant="body" style={{ flex: 1 }}>
        {label}
      </NessieText>
      <NessiePressable
        feedback="fade"
        onPress={() => setDraft(new Date(value))}
        accessibilityLabel={label}
        accessibilityValue={{ text: formatValue(value, mode, locale) }}
        style={{
          minHeight: size.controlCompact,
          paddingHorizontal: space.s12,
          justifyContent: 'center',
          borderRadius: radius.md,
          backgroundColor: palette.surfaceRaised,
        }}
      >
        <NessieText variant="body" color="link">
          {formatValue(value, mode, locale)}
        </NessieText>
      </NessiePressable>
      <Modal
        transparent
        visible={draft !== null}
        animationType="fade"
        onRequestClose={() => setDraft(null)}
        statusBarTranslucent
      >
        <Pressable
          onPress={() => setDraft(null)}
          accessibilityLabel={strings.close}
          style={{ flex: 1, justifyContent: 'center', padding: space.s24, backgroundColor: palette.scrim }}
        >
          <Pressable
            accessibilityViewIsModal
            style={[
              { padding: space.s16, gap: space.s12, borderRadius: radius.xl, backgroundColor: palette.surface },
              elevationStyle('modal'),
            ]}
          >
            {mode !== 'time' ? (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <NessieIconButton
                    icon="chevronLeft"
                    label={strings.previous}
                    onPress={() => change((date) => date.setMonth(month - 1, 1))}
                  />
                  <NessieText variant="heading" align="center" style={{ flex: 1 }}>
                    {shown.toLocaleDateString(locale, { month: 'long', year: 'numeric' })}
                  </NessieText>
                  <NessieIconButton
                    icon="chevronRight"
                    label={strings.next}
                    onPress={() => change((date) => date.setMonth(month + 1, 1))}
                  />
                </View>
                <View style={{ flexDirection: 'row' }}>
                  {weekdays.map((day, index) => (
                    <NessieText key={index} variant="caption" color="inkSubtle" align="center" style={{ flex: 1 }}>
                      {day}
                    </NessieText>
                  ))}
                </View>
                {monthGrid(year, month, weekStartsOn).map((week, row) => (
                  <View key={row} style={{ flexDirection: 'row' }}>
                    {week.map((day, column) => {
                      if (day === null) return <View key={column} style={{ flex: 1 }} />
                      const date = new Date(year, month, day, shown.getHours(), shown.getMinutes())
                      const selected = day === shown.getDate()
                      const enabled = allowed(date)
                      return (
                        <NessiePressable
                          key={column}
                          feedback="fade"
                          disabled={!enabled}
                          onPress={() => setDraft(date)}
                          accessibilityLabel={date.toLocaleDateString(locale, { dateStyle: 'full' })}
                          accessibilityState={{ selected, disabled: !enabled }}
                          style={{ flex: 1, alignItems: 'center' }}
                        >
                          <View
                            style={{
                              width: size.controlCompact,
                              height: size.controlCompact,
                              alignItems: 'center',
                              justifyContent: 'center',
                              borderRadius: radius.full,
                              backgroundColor: selected ? palette.accent : 'transparent',
                            }}
                          >
                            <NessieText
                              variant={selected ? 'labelStrong' : 'label'}
                              color={selected ? 'onAccent' : 'ink'}
                            >
                              {String(day)}
                            </NessieText>
                          </View>
                        </NessiePressable>
                      )
                    })}
                  </View>
                ))}
              </>
            ) : null}
            {mode !== 'date' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.s8 }}>
                <NessieStepper
                  label={props.hourLabel ?? label}
                  value={shown.getHours()}
                  min={0}
                  max={23}
                  onChange={(hours) => change((date) => date.setHours(hours))}
                />
                <NessieText variant="bodyStrong">:</NessieText>
                <NessieStepper
                  label={props.minuteLabel ?? label}
                  value={shown.getMinutes()}
                  min={0}
                  max={59}
                  onChange={(minutes) => change((date) => date.setMinutes(minutes))}
                />
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: space.s8 }}>
              <NessieButton title={strings.cancel} variant="plain" onPress={() => setDraft(null)} />
              <NessieButton
                title={strings.done}
                variant="primary"
                disabled={!allowed(shown)}
                onPress={() => {
                  onChange(shown)
                  setDraft(null)
                }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  )
}
