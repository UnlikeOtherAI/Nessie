import type { T3CredentialServices, T3CredentialTarget } from './credential-authority.js'
import { revalidateT3EnvironmentCredential, type T3AuthenticatedCredential } from './credential-access.js'
import { T3EnvironmentError } from './errors.js'

/** One accepted request/socket, never a credential registry. Idle streams lose authority within 15 seconds. */
export interface T3CredentialLease {
  invalidated: AbortSignal;
  current(purpose?: 'read' | 'command'): Promise<T3AuthenticatedCredential>;
  close(): void;
}
export const createT3CredentialLease = (
  services: T3CredentialServices, admitted: T3AuthenticatedCredential,
  target: T3CredentialTarget, signal: AbortSignal,
): T3CredentialLease => {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  let current = admitted
  const close = () => {
    if (timer) clearTimeout(timer)
    if (deadline) clearTimeout(deadline)
    signal.removeEventListener('abort', close)
    controller.abort()
  }
  const armDeadline = () => {
    if (deadline) clearTimeout(deadline)
    deadline = setTimeout(close, Math.max(0, Math.min(Date.parse(current.admission.expiresAt),
      Date.parse(current.expiresAt)) - Date.now()))
    deadline.unref()
  }
  signal.addEventListener('abort', close, { once: true })
  const check = async (purpose: 'read' | 'command' = 'read') => {
    if (controller.signal.aborted) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
    try {
      const renewed = await revalidateT3EnvironmentCredential(services, current, target, purpose)
      if (controller.signal.aborted) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
      current = renewed
      armDeadline()
      return renewed
    } catch (error) { close(); throw error }
  }
  const schedule = () => {
    if (controller.signal.aborted) return
    timer = setTimeout(() => { void check().then(schedule, () => undefined) }, 15_000)
    timer.unref()
  }
  if (signal.aborted) close()
  else { armDeadline(); schedule() }
  return { invalidated: controller.signal, current: check, close }
}
