import { executePersonalGuestTelephoneTool, personalGuestTelephoneTools } from './telephone-guest-calendar.js'
import type { PhoneCall, PrismaClient } from '@prisma/client'
import { runWebSearch, type LedgerIdentityService } from '@nessie/runtime'
import { z } from 'zod'
import { listThreadMessages } from '../../message-read-model.js'
import { phoneBillingGrant, phoneLedgerAttribution } from './phone-paid-admission.js'
import type { TelephoneCallerContext } from './telephone-caller-context.js'
import { uoaTelephoneService } from './uoa-telephone-service.js'

const Search = z.object({ query: z.string().trim().min(1).max(300) }).strict()
const History = z.object({ contains: z.string().trim().max(120).optional() }).strict()

export const telephoneToolDeclarations = (context: TelephoneCallerContext,
  call?: Pick<PhoneCall, 'direction' | 'callerAccessScope'>) => [
  { type: 'function' as const, name: 'web_search',
    description: 'Search the web for current public information.',
    parameters: { type: 'object', properties: { query: { type: 'string' } },
      required: ['query'], additionalProperties: false } },
  ...(call?.direction === 'inbound' && call.callerAccessScope === 'personal_guest' ? personalGuestTelephoneTools : []),
  ...(context.threadId ? [{ type: 'function' as const, name: 'conversation_history',
    description: 'Read older messages in this caller\'s own conversation with you.',
    parameters: { type: 'object', properties: { contains: { type: 'string' } },
      additionalProperties: false } }] : []),
]

/** The phone number and UOA admission are checked again at each tool boundary.
 * Only the admitted caller's own conversation can be read; web search is public.
 */
export const executeTelephoneTool = async (input: {
  prisma: PrismaClient; identity: LedgerIdentityService; call: PhoneCall
  context: TelephoneCallerContext; name: string; args: unknown; toolCallId: string
}): Promise<string> => {
  const { prisma, call, context } = input
  const current = await prisma.phoneCall.findUnique({ where: { id: call.id } })
  if (!current || current.endedAt || current.streamSid !== call.streamSid
    || current.callerSubject !== call.callerSubject || current.callerTokenVersion !== call.callerTokenVersion) {
    return JSON.stringify({ ok: false, error: 'The call is no longer authorised.' })
  }
  const { grant, allocation } = await phoneBillingGrant(prisma, current)
  if (call.direction === 'inbound') {
    const admission = await uoaTelephoneService().callAdmission({ organizationId: call.organizationId,
      teamId: call.teamId, callId: call.id, number: call.fromNumber,
      ownerSubject: allocation.personalOwnerSub })
    if (admission.status !== 'admitted' || admission.subject !== call.callerSubject
      || admission.tokenVersion !== call.callerTokenVersion) {
      return JSON.stringify({ ok: false, error: 'The caller is no longer verified.' })
    }
  }
  if (['owner_availability', 'request_owner_booking'].includes(input.name)) {
    return executePersonalGuestTelephoneTool(input)
  }
  if (input.name === 'web_search') {
    const parsed = Search.safeParse(input.args)
    if (!parsed.success) return JSON.stringify({ ok: false, error: 'Invalid search query.' })
    const output = await runWebSearch(parsed.data.query, { count: 4,
      ledgerIdentity: input.identity, toolCallId: `telephone:${call.id}:${input.toolCallId}`,
      attribution: phoneLedgerAttribution(current, grant.billing_origin!) })
    return JSON.stringify({ ok: true, results: (output.results ?? []).slice(0, 4).map(result => ({
      title: result.title, snippet: (result.snippet ?? '').slice(0, 800), url: result.url,
    })) })
  }
  if (input.name === 'conversation_history' && context.threadId && context.viewerUserId
    && ['personal_owner', 'team_member'].includes(call.callerAccessScope ?? '')) {
    const parsed = History.safeParse(input.args)
    if (!parsed.success) return JSON.stringify({ ok: false, error: 'Invalid history request.' })
    const page = await listThreadMessages(prisma, context.threadId, { limit: 120,
      organizationId: call.organizationId, viewerUserId: context.viewerUserId })
    const needle = parsed.data.contains?.toLocaleLowerCase()
    const messages = page.data.filter(message => !message.deletedAt && message.content.trim()
      && (!needle || message.content.toLocaleLowerCase().includes(needle)))
      .slice(0, 15).reverse().map(message => ({
        role: message.role === 'user' ? 'caller' : 'assistant', text: message.content.slice(0, 1200),
      }))
    return JSON.stringify({ ok: true, messages })
  }
  return JSON.stringify({ ok: false, error: 'This telephone tool is unavailable.' })
}
