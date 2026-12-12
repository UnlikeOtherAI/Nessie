import type { AuthorizedActionContext } from '@nessie/schemas'
import { SmsProviderError } from '@nessie/team-admin'
import { guardTelephoneVerification } from '../../routes/auth-rate-limit.js'
import { resolveTeamAppUrl } from '../../services/team-app-address.js'
import { changeTelephoneProfile, readTelephoneProfile, startTelephoneVerification,
  TelephoneProfileError, TelephoneProfileNumber, TelephoneProfileVisibility,
} from '../../services/voice/telephony/phone-profile.js'
import { CLIENTS_UNAVAILABLE, clientsCall } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpClientsRuntime } from '../clients-runtime.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { admitClientsPerson } from './clients-person.js'

type Runtime = NonNullable<McpClientsRuntime['numberAdministration']>

const withProfile = async <T>(context: McpToolContext, scope: 'clients_read' | 'clients_write' | 'clients_send',
  work: (runtime: Runtime, actor: AuthorizedActionContext) => Promise<T>) => {
  requireScope(context.scopes, scope)
  const runtime = context.clients?.numberAdministration
  if (!runtime) return CLIENTS_UNAVAILABLE
  if (context.actorContext.actor.actorType !== 'user') return { code: 'FORBIDDEN', error: 'User actor required' }
  const admitted = await admitClientsPerson(context)
  if ('code' in admitted) return admitted
  return clientsCall(async () => {
    try {
      return await work(runtime, admitted.actor)
    } catch (error) {
      if (error instanceof TelephoneProfileError) return { code: error.code, error: error.message }
      if (error instanceof SmsProviderError) {
        return { code: error.code, error: 'Phone verification is temporarily unavailable' }
      }
      throw error
    }
  })
}

export const telephoneProfileTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_telephone_profile_get', title: 'Read your telephone profile', effect: 'read', openWorld: true,
    description: 'Read the connected person’s telephone number, verification status, visibility and whether this team can send a code.',
    inputSchema: {},
    run: (context) => withProfile(context, 'clients_read', ({ deps, sms }, actor) =>
      readTelephoneProfile(deps, sms, actor)),
  },
  {
    name: 'nessie_clients_telephone_profile_set', title: 'Save your telephone number', effect: 'write', openWorld: true,
    description: 'Save a telephone number on the connected person’s profile without verifying it, as Your settings › '
      + 'Profile does when this team cannot send a code. Use nessie_clients_telephone_profile_verification_start '
      + 'instead when nessie_clients_telephone_profile_get says a code can be sent.',
    inputSchema: { number: TelephoneProfileNumber.describe('The telephone number in international format, such as +447700900123.') },
    run: (context, input) => withProfile(context, 'clients_write', ({ deps }, actor) =>
      changeTelephoneProfile(deps, actor, { action: 'set', number: TelephoneProfileNumber.parse(input.number) })),
  },
  {
    name: 'nessie_clients_telephone_profile_verification_start', title: 'Send a telephone verification code',
    effect: 'write', openWorld: true,
    description: 'Start verification of a telephone number and send its code by SMS. Give the person the verification URL so they can enter the code in Your settings › Profile.',
    inputSchema: { number: TelephoneProfileNumber.describe('The telephone number in international format, such as +447700900123.') },
    run: (context, input) => withProfile(context, 'clients_send', async ({ deps, sms }, actor) => {
      const { adminOrigin, requestMetadata } = context
      if (!requestMetadata) {
        return { code: 'TELEPHONE_VERIFICATION_UNAVAILABLE', error: 'Telephone verification is unavailable on this server.' }
      }
      const number = TelephoneProfileNumber.parse(input.number)
      const rate = await guardTelephoneVerification(deps.rateLimiter, deps.config, actor, requestMetadata)
      if (!rate.allowed) return { code: 'RATE_LIMITED', error: 'Too many requests', retryAfterSeconds: rate.retryAfterSeconds }
      const externalTeam = actor.actionContext.uoaIdentity?.teamId
      const browserAddress = deps.teamHostBaseDomain && externalTeam
        ? await resolveTeamAppUrl(deps, externalTeam) : adminOrigin
      if (!browserAddress) {
        return { code: 'TELEPHONE_VERIFICATION_UNAVAILABLE', error: 'The Profile address is unavailable.' }
      }
      const url = new URL(browserAddress)
      url.pathname = url.pathname.replace(/\/$/, '') + '/settings/profile'
      const { challengeId, expiresAt } = await startTelephoneVerification(deps, sms, actor, number)
      url.hash = new URLSearchParams({ telephoneChallenge: challengeId }).toString()
      return { verificationUrl: url.href, expiresAt }
    }),
  },
  {
    name: 'nessie_clients_telephone_profile_visibility_set', title: 'Set telephone number visibility',
    effect: 'write', openWorld: true,
    description: 'Keep the connected person’s verified number private or show it to teammates.',
    inputSchema: { visibility: TelephoneProfileVisibility },
    run: (context, input) => withProfile(context, 'clients_write', ({ deps }, actor) =>
      changeTelephoneProfile(deps, actor, {
        action: 'visibility', visibility: TelephoneProfileVisibility.parse(input.visibility),
      })),
  },
  {
    name: 'nessie_clients_telephone_profile_remove', title: 'Remove your telephone number', effect: 'delete', openWorld: true,
    description: 'Remove the connected person’s number from their profile.',
    inputSchema: {},
    run: (context) => withProfile(context, 'clients_write', ({ deps }, actor) =>
      changeTelephoneProfile(deps, actor, { action: 'remove' })),
  },
]
