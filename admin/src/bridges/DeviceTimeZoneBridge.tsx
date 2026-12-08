import { useDeviceTimeZone } from '../facades/person-settings/time-zone'

/**
 * The person's time zone follows this device until they choose one
 * (docs/standards/person-settings.md → "Time zone"). Mounted once in the
 * signed-in shell, work and family alike; it renders nothing.
 */
export const DeviceTimeZoneBridge = () => {
  useDeviceTimeZone()
  return null
}
