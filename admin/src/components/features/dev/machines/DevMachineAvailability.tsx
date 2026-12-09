import { useId, useState } from 'react'
import {
  DEV_MAX_SESSIONS_LIMIT,
  defaultWorkingHours,
  DevMachineSettingsSchema,
  type DevMachine,
  type DevMachineSettings,
  type DevMachineSettingsUpdate,
  type DevUse,
  type DevUseAvailability,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useSaveDevMachineSettings } from '../../../../facades/dev/hooks'
import { Switch } from '../../../primitives/Switch'
import { Section } from '../../../shared/PageBody'
import { deviceTimeZone } from '../../../../lib/time-zones'
import { WeeklyHoursFields } from '../../../shared/WeeklyHoursFields'

type HoursMode = 'any' | 'within' | 'outside'
const HOURS_MODES: HoursMode[] = ['any', 'within', 'outside']

/** One use of the machine: on or off, and when. */
const UseFields = ({ disabled, onChange, use, value }: {
  disabled: boolean
  onChange: (next: DevUseAvailability) => void
  use: DevUse
  value: DevUseAvailability
}) => {
  const { t } = useTranslation('dev')
  const id = useId()
  const mode: HoursMode = value.hours?.mode ?? 'any'
  const setMode = (next: HoursMode) => onChange({
    ...value,
    hours: next === 'any' ? null : {
      mode: next, hours: value.hours?.hours ?? defaultWorkingHours(deviceTimeZone()),
    },
  })
  return (
    <Section description={t(`availability.${use}.description`)} title={t(`availability.${use}.title`)}>
      <div className="max-w-xl">
        <Switch checked={value.enabled} disabled={disabled} label={t(`availability.${use}.switch`)}
          onChange={enabled => onChange({ ...value, enabled })}
          rowContent={<span className="text-sm">{t(`availability.${use}.switch`)}</span>} />
      </div>
      {value.enabled ? (
        <div className="grid max-w-xl gap-3">
          <div className="grid gap-2 text-sm">
            <label htmlFor={`${id}-when`}>{t('availability.when')}</label>
            <select className="admin-input min-h-11" disabled={disabled} id={`${id}-when`} value={mode}
              onChange={event => setMode(event.target.value as HoursMode)}>
              {HOURS_MODES.map(option => (
                <option key={option} value={option}>{t(`availability.hours.${option}`)}</option>
              ))}
            </select>
          </div>
          {value.hours ? (
            <WeeklyHoursFields
              disabled={disabled}
              hours={value.hours.hours}
              labels={{
                from: day => t('availability.from', { day }),
                until: day => t('availability.until', { day }),
                off: t(`availability.dayOff.${value.hours.mode}`),
                zone: t('availability.zone'),
              }}
              onChange={hours => onChange({ ...value, hours: { mode: value.hours!.mode, hours } })}
            />
          ) : null}
        </div>
      ) : null}
    </Section>
  )
}

/**
 * What a machine may be used for and when: whether it is a personal computer
 * or a team machine, coding sessions and builds each with their hours, and
 * how many sessions may run at once. A change is saved when it is made; a
 * half-typed time waits until it is a time again.
 */
export const DevMachineAvailability = ({ machine }: { machine: DevMachine }) => {
  const { t } = useTranslation('dev')
  const id = useId()
  const save = useSaveDevMachineSettings(machine.id)
  const [draft, setDraft] = useState<DevMachineSettings | null>(null)
  const settings = draft ?? machine.settings
  const disabled = !machine.viewer.canManage
  const apply = (update: DevMachineSettingsUpdate) => {
    const next = { ...settings, ...update }
    setDraft(next)
    if (!DevMachineSettingsSchema.safeParse(next).success) return
    save.mutate(update, { onSuccess: () => setDraft(current => (current === next ? null : current)) })
  }
  const invalid = draft !== null && !DevMachineSettingsSchema.safeParse(draft).success
  return (
    <div className="grid min-w-0 gap-8" data-testid="dev-machine-availability">
      {disabled ? <p className="text-sm text-[color:var(--tx2)]">{t('availability.readOnly')}</p> : null}
      <Section description={t('availability.kind.description')} title={t('availability.kind.title')}>
        <fieldset className="grid gap-2" disabled={disabled}>
          <legend className="sr-only">{t('availability.kind.title')}</legend>
          {(['personal', 'team'] as const).map(kind => (
            <label className="flex min-h-11 items-start gap-3 text-sm" key={kind}>
              <input checked={settings.kind === kind} className="mt-1" name={`${id}-kind`} type="radio"
                onChange={() => apply({ kind })} />
              <span className="grid gap-0.5">
                <strong className="font-semibold">{t(`availability.kind.${kind}.label`)}</strong>
                <span className="text-[color:var(--tx2)]">{t(`availability.kind.${kind}.hint`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </Section>
      <UseFields disabled={disabled} onChange={sessions => apply({ sessions })} use="sessions"
        value={settings.sessions} />
      <Section description={t('availability.limit.description')} title={t('availability.limit.title')}>
        <div className="grid max-w-xs gap-2 text-sm">
          <label htmlFor={`${id}-limit`}>{t('availability.limit.label')}</label>
          <input className="admin-input min-h-11" disabled={disabled} id={`${id}-limit`} inputMode="numeric"
            max={DEV_MAX_SESSIONS_LIMIT} min={1} type="number" value={settings.maxSessions}
            onChange={event => apply({ maxSessions: Number(event.target.value) })} />
        </div>
        {settings.kind === 'personal' ? (
          <div className="max-w-xl">
            <Switch checked={settings.lendToTeam} disabled={disabled} label={t('availability.lend.label')}
              onChange={lendToTeam => apply({ lendToTeam })}
              rowContent={(
                <span className="grid gap-0.5 text-sm">
                  <span>{t('availability.lend.label')}</span>
                  <span className="text-[color:var(--tx2)]">{t('availability.lend.hint')}</span>
                </span>
              )} />
          </div>
        ) : null}
      </Section>
      <UseFields disabled={disabled} onChange={builds => apply({ builds })} use="builds" value={settings.builds} />
      {invalid ? <p className="text-sm text-[color:var(--tx2)]" role="alert">{t('availability.invalid')}</p> : null}
      {save.isError ? <p className="text-sm text-[color:var(--danger)]" role="alert">
        {t('availability.saveError')}</p> : null}
    </div>
  )
}
