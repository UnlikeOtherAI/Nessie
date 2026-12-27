import { useId, useState } from 'react'
import {
  DEV_MAX_SESSIONS_LIMIT,
  defaultWorkingHours,
  DevMachineSettingsSchema,
  DevMachineSettingsUpdateSchema,
  type DevMachine,
  type DevMachineSettingsUpdate,
  type DevUse,
  type DevUseAvailability,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useSaveDevMachineSettings } from '../../../../facades/dev/hooks'
import { useAutosave } from '../../../../hooks/useAutosave'
import { Switch } from '../../../primitives/Switch'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { Section } from '../../../shared/PageBody'
import { SaveStatus } from '../../../shared/SaveStatus'
import { deviceTimeZone } from '../../../../lib/time-zones'
import { WeeklyHoursFields } from '../../../shared/WeeklyHoursFields'

type HoursMode = 'any' | 'within' | 'outside'
const HOURS_MODES: HoursMode[] = ['any', 'within', 'outside']

/** One use of the machine: on or off, and when. */
const UseFields = ({ disabled, onChange, saved, use, value }: {
  disabled: boolean
  onChange: (next: DevUseAvailability) => void
  saved: DevUseAvailability
  use: DevUse
  value: DevUseAvailability
}) => {
  const { t } = useTranslation('dev')
  const id = useId()
  const invalid = !DevMachineSettingsSchema.shape[use].safeParse(value).success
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
          onChange={enabled => onChange({ ...(!enabled && invalid ? saved : value), enabled })}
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
          {invalid ? <p className="text-sm text-[color:var(--tx2)]" role="alert">{t('availability.invalid')}</p> : null}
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
  const [draft, setDraft] = useState<DevMachineSettingsUpdate>({})
  const [limitChecked, setLimitChecked] = useState(false)
  const settings = { ...machine.settings, ...draft }
  const disabled = !machine.viewer.canManage
  // Drop only the edits this answer settles. Another field may still be
  // incomplete, or the same control may have changed again during the write.
  const settle = (patch: DevMachineSettingsUpdate) => setDraft(current => {
    const remaining = { ...current }
    for (const key of Object.keys(patch) as (keyof DevMachineSettingsUpdate)[]) {
      if (current[key] === patch[key]) delete remaining[key]
    }
    return remaining
  })
  const autosave = useAutosave<DevMachineSettingsUpdate>(async patch => {
    await save.mutateAsync(patch)
    settle(patch)
  }, settle)
  const apply = (update: DevMachineSettingsUpdate) => {
    setDraft(current => ({ ...current, ...update }))
    if (DevMachineSettingsUpdateSchema.safeParse(update).success) autosave.save(update)
  }
  const limitValid = DevMachineSettingsSchema.shape.maxSessions.safeParse(settings.maxSessions).success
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
      <UseFields disabled={disabled} onChange={sessions => apply({ sessions })} saved={machine.settings.sessions} use="sessions"
        value={settings.sessions} />
      <Section description={t('availability.limit.description')} title={t('availability.limit.title')}>
        <FormField className="max-w-xs" id={`${id}-limit`} label={t('availability.limit.label')}
          error={limitValid || !limitChecked ? undefined : t('availability.limit.invalid', { max: DEV_MAX_SESSIONS_LIMIT })}>
          <Input className="min-h-11" disabled={disabled} inputMode="numeric"
            max={DEV_MAX_SESSIONS_LIMIT} min={1} type="number"
            value={Number.isNaN(settings.maxSessions) ? '' : settings.maxSessions}
            onBlur={() => setLimitChecked(true)}
            onKeyDown={event => { if (event.key === 'Enter') setLimitChecked(true) }}
            onChange={event => {
              setLimitChecked(false)
              apply({ maxSessions: event.target.valueAsNumber })
            }} />
        </FormField>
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
      <UseFields disabled={disabled} onChange={builds => apply({ builds })} saved={machine.settings.builds} use="builds"
        value={settings.builds} />
      {!disabled ? <SaveStatus error={t('availability.saveError')} onRetry={autosave.retry} state={autosave.state} /> : null}
    </div>
  )
}
