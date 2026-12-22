import { useEffect, useMemo, useState } from 'react'
import { AGENT_HOURS_DAYS, type AgentHours, type AgentHoursDay } from '@nessie/schemas'

import { useMemberAgentHours, useUpdateMemberAgentHours } from '../../../facades/member-rules/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAutosave } from '../../../hooks/useAutosave'
import { Input, Select } from '../../shared/FormControls'
import { SaveStatus } from '../../shared/SaveStatus'
import { SwitchRow } from '../../shared/SwitchRow'
import type { RulesMember } from './MemberGuidancePanel'
import { useMemberRulesCopy } from './member-rules-copy'

/** Monday 1 January 2024, for naming the days in the reader's language. */
const A_MONDAY = Date.UTC(2024, 0, 1, 12)
const DAY_MS = 86_400_000

const deviceTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

export const defaultHours = (): AgentHours => ({
  days: [...AGENT_HOURS_DAYS], start: '07:00', end: '20:00', timeZone: deviceTimeZone(),
})

export const timeZones = (current: string): string[] => {
  const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
  return all.includes(current) ? all : [current, ...all]
}

type Patch = { hours: AgentHours | null }

/**
 * Admin › People › a member › Hours (docs/standards/member-agent-rules.md):
 * the days and times the member's agents answer, off by default. Outside them
 * an agent replies once to say when it is back. The switch saves when it is
 * pressed and every change after it saves as it is made.
 */
export function useAgentHoursPanel(member: RulesMember) {
  const { copy, language, ready } = useMemberRulesCopy()
  const userId = member.userId
  const query = useMemberAgentHours(userId)
  const update = useUpdateMemberAgentHours(userId ?? '')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [pressed, setPressed] = useState<Patch | null>(null)
  const autosave = useAutosave<Patch>(
    async (patch) => { await update.mutateAsync(patch) },
    (_patch, caught) => {
      setPressed(null)
      setSaveError(formErrorMessage(caught, copy('hours.saveFailed')))
    },
  )
  const stored = query.data?.hours
  useEffect(() => setPressed(null), [stored])
  const dayNames = useMemo(() => {
    const format = new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' })
    return Object.fromEntries(AGENT_HOURS_DAYS.map((day, index) =>
      [day, format.format(new Date(A_MONDAY + index * DAY_MS))])) as Record<AgentHoursDay, string>
  }, [language])

  const hours = pressed ? pressed.hours : stored ?? null
  const refusal = !userId ? 'not_signed_in' : query.data?.refusal
  const disabled = !query.data || refusal !== undefined
  const save = (next: AgentHours | null) => {
    setSaveError(null)
    setPressed({ hours: next })
    autosave.save({ hours: next })
  }
  const toggleDay = (day: AgentHoursDay) => {
    if (!hours) return
    const days = hours.days.includes(day) ? hours.days.filter((entry) => entry !== day)
      : AGENT_HOURS_DAYS.filter((entry) => entry === day || hours.days.includes(entry))
    if (days.length > 0) save({ ...hours, days })
  }
  const setTime = (field: 'start' | 'end', value: string) => {
    if (!hours || !/^\d{2}:\d{2}$/u.test(value)) return
    const next = { ...hours, [field]: value }
    // Equal times are no window at all: keep what was typed on screen, unsaved,
    // until the other time is changed too.
    if (next.start === next.end) setPressed({ hours: next })
    else save(next)
  }

  return { copy, ready, query, saveError, autosave, dayNames, hours, refusal, disabled, save, toggleDay,
    setTime }
}

export const AgentHoursPanel = ({ member }: { member: RulesMember }) => {
  const { copy, ready, query, saveError, autosave, dayNames, hours, refusal, disabled, save, toggleDay,
    setTime } = useAgentHoursPanel(member)
  if (!ready) return null
  return (
    <section className="space-y-3 border-t border-[color:var(--sep)] pt-4" data-testid="member-agent-hours">
      <h3 className="text-sm font-medium text-[color:var(--tx)]">{copy('hours.title')}</h3>
      {query.isError ? <p className="text-xs text-[color:var(--danger-text)]">{copy('hours.loadFailed')}</p> : null}
      <SwitchRow
        checked={hours !== null}
        description={copy('hours.description', { name: member.name })}
        disabled={disabled}
        label={copy('hours.switch')}
        onChange={(checked) => save(checked ? defaultHours() : null)}
      />
      <SaveStatus error={saveError} onRetry={autosave.retry} state={autosave.state} />
      {refusal ? (
        <p className="text-xs text-[color:var(--tx3)]">{copy(`refusal.${refusal}`, { name: member.name })}</p>
      ) : null}
      {hours && !refusal ? (
        <div className="space-y-3">
          <fieldset className="space-y-1">
            <legend className="text-xs text-[color:var(--tx3)]">{copy('hours.days')}</legend>
            <div className="flex flex-wrap gap-1.5">
              {AGENT_HOURS_DAYS.map((day) => {
                const on = hours.days.includes(day)
                return (
                  <button
                    aria-pressed={on}
                    className={`admin-button admin-button-compact ${on ? 'admin-button-primary' : 'admin-button-secondary'}`}
                    data-testid={`member-agent-hours-day-${day}`}
                    disabled={on && hours.days.length === 1}
                    key={day}
                    onClick={() => toggleDay(day)}
                    type="button"
                  >
                    {dayNames[day]}
                  </button>
                )
              })}
            </div>
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="block text-xs text-[color:var(--tx3)]">{copy('hours.from')}</span>
              <Input data-testid="member-agent-hours-start" onChange={(event) => setTime('start', event.target.value)}
                type="time" value={hours.start} />
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-[color:var(--tx3)]">{copy('hours.to')}</span>
              <Input data-testid="member-agent-hours-end" onChange={(event) => setTime('end', event.target.value)}
                type="time" value={hours.end} />
            </label>
          </div>
          {hours.end < hours.start ? (
            <p className="text-xs text-[color:var(--tx3)]">{copy('hours.overnight')}</p>
          ) : null}
          <label className="block space-y-1">
            <span className="block text-xs text-[color:var(--tx3)]">{copy('hours.timeZone')}</span>
            <Select onChange={(event) => save({ ...hours, timeZone: event.target.value })} value={hours.timeZone}>
              {timeZones(hours.timeZone).map((zone) => (
                <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>
              ))}
            </Select>
          </label>
        </div>
      ) : null}
    </section>
  )
}
