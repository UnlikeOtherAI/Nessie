import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { readCurrentUoaSelfProfile } from '@nessie/runtime'
import { FinanceBankActionResultSchema, FinanceBankStartedSchema, FinanceBankStartSchema, FinanceBankIdSchema } from '@nessie/schemas/finance-bank-connections'
import { resolveAdminOrigin } from '../lib/public-admin-origin.js'
import { resolveTeamAppUrl } from '../services/team-app-address.js'
import { bankAccess, disconnectBank, finishBankConnection, readBankSettings, refreshBankConnection,
  startBankConnection } from '../services/finance-bank/service.js'
import { configuredBankProvider } from '../services/finance-bank/plaid.js'
import { saltEdgeSettings } from '../services/finance-bank/saltedge-client.js'
import { createSaltEdgeProvider } from '../services/finance-bank/saltedge.js'
import type { BankServices } from '../services/finance-bank/service.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const path = '/api/finance/bank-connections'
const empty = z.object({}).strict()
function configuredProviders(deps: RouteDeps): BankServices['providers'] {
  const plaid = configuredBankProvider()
  const saltEdge = saltEdgeSettings()
  return { ...(plaid && { plaid }), ...(saltEdge && { saltedge: createSaltEdgeProvider(saltEdge, deps.prisma) }) }
}
export function registerFinanceBankConnections(app: FastifyInstance, deps: RouteDeps,
  providers = configuredProviders(deps)) {
  const run = createFinanceNativeRouteBoundary(deps)
  const services = { prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing, providers }
  app.get(path, (request, reply) => run(request, reply, false, async actor => {
    if (!parse(empty, request.query, reply)) return
    const view = await bankAccess(deps.prisma, actor, 'view')
    try { return await readBankSettings(services, actor, view) } finally { await view.recheckDelivery(deps.prisma) }
  }))
  app.post(path, (request, reply) => run(request, reply, true, async actor => {
    const input = parse(FinanceBankStartSchema, request.body, reply)
    if (!input || !parse(empty, request.query, reply)) return
    const view = await bankAccess(deps.prisma, actor, 'view')
    const link = await bankAccess(deps.prisma, actor, 'link')
    if (input.provider === 'saltedge' && !actor.actionContext.uoaIdentity) throw new Error('Current work identity required')
    try {
      const external = actor.actionContext.uoaIdentity?.teamId
      const address = deps.teamHostBaseDomain && external ? await resolveTeamAppUrl(deps, external) : null
      const url = address ?? resolveAdminOrigin(deps.config)
      if (!url) throw new Error('Bank return address unavailable')
      const email = async () => {
        const profile = await readCurrentUoaSelfProfile(actor.actionContext.uoaIdentity ?? undefined, {
          assuranceResolver: deps.uoaAssuranceResolver,
        })
        if (!profile.email) throw new Error('Salt Edge requires a current work email')
        await view.recheckDelivery(deps.prisma)
        await link.recheckDelivery(deps.prisma)
        return profile.email
      }
      const result = await startBankConnection(services, [view, link], input.id, input.provider, url, email)
      return FinanceBankStartedSchema.parse(result)
    } finally { await view.recheckDelivery(deps.prisma); await link.recheckDelivery(deps.prisma) }
  }))
  for (const [action, execute] of [['finish', finishBankConnection], ['refresh', refreshBankConnection],
    ['disconnect', disconnectBank]] as const) {
    app.post(path + '/:id/' + action, (request, reply) => run(request, reply, 'empty', async actor => {
      const params = parse(FinanceBankIdSchema, request.params, reply)
      if (!params || !parse(empty, request.query, reply) || !parse(empty, request.body, reply)) return
      const view = await bankAccess(deps.prisma, actor, 'view')
      const write = await bankAccess(deps.prisma, actor, action === 'disconnect' ? 'revoke' : 'link')
      try { return FinanceBankActionResultSchema.parse(await execute(services, [view, write], params.id)) }
      finally { await view.recheckDelivery(deps.prisma); await write.recheckDelivery(deps.prisma) }
    }))
  }
}
