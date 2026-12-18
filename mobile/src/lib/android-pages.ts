export { isAndroidPage } from '@nessie/screen-bar'

export const launchPaths = ['/channels', '/threads', '/unread-messages', '/alerts', '/comms/tasks'] as const
export function launchDestination(path: string | null, push: string | null, selected?: string) {
  if (path !== '/channels' || push || !selected) return null
  return launchPaths.find(value => value === selected && value !== path) ?? null
}
