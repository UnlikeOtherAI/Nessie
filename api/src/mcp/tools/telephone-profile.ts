import { z } from 'zod'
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

const TelephoneProfileActionSchema = z.enum(['set', 'verification_start', 'visibility_set', 'remove'])

export const telephoneProfileTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_telephone_profile_get', title: 'Read your telephone profile', effect: 'read', openWorld: true,
    description: 'Read the connected person’s telephone number, verification status, visibility and whether this team can send a code.',
    inputSchema: {},
    run: (context) => withProfile(context, 'clients_read', ({ deps, sms }, actor) =>
      readTelephoneProfile(deps, sms, actor)),
  },
  {
    name: 'nessie_clients_telephone_profile_write', title: 'Save, verify, set visibility or remove your telephone number',
    effect: 'write', openWorld: true,
    effectForInput: ({ action }) => action === 'remove' ? 'delete' : 'write',
    description: 'Manage the connected person’s profile telephone number: `action` set (save unverified `number`), '
      + 'verification_start (send SMS code for `number`, requires `clients_send`, returns verification URL), '
      + 'visibility_set (set `visibility`), or remove (delete runner; remove number from profile).',
    inputSchema: {
      action: TelephoneProfileActionSchema,
      number: TelephoneProfileNumber.describe('The telephone number in international format, such as +447700900123.').optional(),
      visibility: TelephoneProfileVisibility.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, input.action === 'verification_start' ? 'clients_send' : 'clients_write')
      const action = TelephoneProfileActionSchema.parse(input.action)
      if (action === 'verification_start') {
        return withProfile(context, 'clients_send', async ({ deps, sms }, actor) => {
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
        })
      }
      if (action === 'set') {
        return withProfile(context, 'clients_write', ({ deps }, actor) =>
          changeTelephoneProfile(deps, actor, { action: 'set', number: TelephoneProfileNumber.parse(input.number) }))
      }
      if (action === 'visibility_set') {
        return withProfile(context, 'clients_write', ({ deps }, actor) =>
          changeTelephoneProfile(deps, actor, {
            action: 'visibility', visibility: TelephoneProfileVisibility.parse(input.visibility),
          }))
      }
      return withProfile(context, 'clients_write', ({ deps }, actor) =>
        changeTelephoneProfile(deps, actor, { action: 'remove' }))
    },
  },
]
