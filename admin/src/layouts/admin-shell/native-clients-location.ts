import { matchSurface } from '../../navigation/surfaces'

/** Called inside the admitted work-team shell. Family and project calendars have their own routers. */
export function isNativeClientsPage(path: string): boolean {
  const surface = matchSurface(path)?.surface
  if (!surface || surface.type === 'root' || surface.type === 'redirect') return false
  return path.startsWith('/comms/') || ((path === '/calendar' || path === '/mail' || path.startsWith('/mail/'))
    && surface.section === 'comms')
}

export function clientsPresentation(billing: { required: boolean; allowed?: boolean; failed: boolean },
  intro: 'ready' | 'pending' | 'web'): 'native' | 'loading' | 'web' {
  if (billing.required && billing.allowed !== true) {
    return billing.allowed === false || billing.failed ? 'web' : 'loading'
  }
  return intro === 'ready' ? 'native' : intro === 'pending' ? 'loading' : 'web'
}

/** Filter and one-shot query updates edit the current history entry. */
export const replacesClientsLocation = (pathname: string, target: string) =>
  target.split(/[?#]/, 1)[0] === pathname
