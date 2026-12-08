import { useId, useMemo } from 'react'

import { useSetTimeZone, useTimeZone } from '../../../facades/person-settings/time-zone'
import { detectedTimeZone, supportedTimeZones, timeZoneLabel } from '../../../lib/time-zones'
import { Select } from '../../shared/FormControls'

export type TimeZoneFieldLabels = {
  label: string
  /** One sentence on what it does. */
  hint: string
  /** "Automatic ({zone})": the option that follows this device. */
  automatic: (zone: string) => string
  /** Said while the zone follows the device. */
  follows: string
  /** Said when a chosen zone is not the one this device is on. */
  deviceElsewhere: (zone: string) => string
  saveFailed: string
}

const AUTOMATIC = '__device__'

/**
 * The zone the person keeps (docs/standards/person-settings.md → "Time
 * zone"): Automatic follows this device, any other choice stays until they
 * change it. It saves when it is chosen. Agents read times in it and the
 * person's working hours are in it.
 */
export const TimeZoneField = ({ labels }: { labels: TimeZoneFieldLabels }) => {
  const id = useId()
  const zone = useTimeZone()
  const save = useSetTimeZone()
  const device = detectedTimeZone()
  const zones = useMemo(() => supportedTimeZones(zone.timeZone), [zone.timeZone])
  const value = zone.followsDevice && device ? AUTOMATIC : zone.timeZone
  const choose = (next: string) => {
    if (next === AUTOMATIC) {
      if (device) save.mutate({ timeZone: device, followsDevice: true })
      return
    }
    save.mutate({ timeZone: next, followsDevice: false })
  }
  return (
    <div className="time-zone-field grid gap-2">
      <label className="text-sm font-medium text-[color:var(--tx)]" htmlFor={id}>{labels.label}</label>
      <Select
        aria-describedby={`${id}-hint`}
        className="time-zone-select min-w-0"
        disabled={!zone.isLoaded || save.isPending}
        id={id}
        onChange={(event) => choose(event.target.value)}
        value={value}
      >
        {device ? <option value={AUTOMATIC}>{labels.automatic(timeZoneLabel(device))}</option> : null}
        {zones.map((entry) => <option key={entry} value={entry}>{timeZoneLabel(entry)}</option>)}
      </Select>
      <p className="text-sm text-[color:var(--tx2)]" id={`${id}-hint`}>
        {labels.hint}{' '}
        {zone.followsDevice ? labels.follows
          : device && zone.setAtScope === 'user' && device !== zone.timeZone
            ? labels.deviceElsewhere(timeZoneLabel(device)) : null}
      </p>
      {save.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{labels.saveFailed}</p> : null}
    </div>
  )
}
