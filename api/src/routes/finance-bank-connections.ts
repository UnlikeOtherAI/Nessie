import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceBankDirectoryQuerySchema, FinanceBankDirectorySchema, FinanceBankActionResultSchema, FinanceBankStartedSchema, FinanceBankStartSchema, FinanceBankIdSchema } from '@nessie/schemas/finance-bank-connections'
import { resolveAdminOrigin } from '../lib/public-admin-origin.js'
import { resolveTeamAppUrl } from '../services/team-app-address.js'
import { bankAccess, disconnectBank, finishBankConnection, readBankSettings, refreshBankConnection,
  startBankConnection } from '../services/finance-bank/service.js'
import { configuredBankProvider } from '../services/finance-bank/plaid.js'
import { finApiSettings } from '../services/finance-bank/finapi-client.js'
import { createFinApiProvider } from '../services/finance-bank/finapi.js'
import { saltEdgeSettings } from '../services/finance-bank/saltedge-client.js'
import { createSaltEdgeProvider } from '../services/finance-bank/saltedge.js'
import type { BankServices } from '../services/finance-bank/service.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { readFinanceEntityQuery } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const path = '/api/v1/finance/bank-connections'
const empty = z.object({}).strict()
function configuredProviders(deps: RouteDeps): BankServices['providers'] {
  const plaid = configuredBankProvider()
  const saltEdge = saltEdgeSettings()
  const finApi = finApiSettings()
  return {
    ...(plaid && { plaid }),
    ...(saltEdge && { saltedge: createSaltEdgeProvider(saltEdge, deps.prisma) }),
    ...(finApi && { finapi: createFinApiProvider(finApi, deps.prisma, deps.encryptionKeyRing) }),
  }
}
export function registerFinanceBankConnections(app: FastifyInstance, deps: RouteDeps,
  providers = configuredProviders(deps)) {
  const run = createFinanceNativeRouteBoundary(deps)
  const services = { prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing, providers }
  app.get(path, (request, reply) => run(request, reply, false, async actor => {
    const { entityRef, query } = readFinanceEntityQuery(request)
    if (!parse(empty, query, reply)) return
    const view = await bankAccess(deps.prisma, actor, 'view')
    try { return await readBankSettings(services, actor, view, { entityId: entityRef }) }
    finally { await view.recheckDelivery(deps.prisma) }
  }))
  app.get(path + '/directory', (request, reply) => run(request, reply, false, async actor => {
    const input = parse(FinanceBankDirectoryQuerySchema, readFinanceEntityQuery(request).query, reply)
    if (!input) return
    const view = await bankAccess(deps.prisma, actor, 'view')
    const link = await bankAccess(deps.prisma, actor, 'link')
    try {
      if (!providers.finapi?.directory) throw new Error('Bank directory unavailable')
      const directory = await providers.finapi.directory(input)
      return FinanceBankDirectorySchema.parse({ ...directory,
        organizationId: view.organizationId, teamId: view.teamId })
    } finally { await view.recheckDelivery(deps.prisma); await link.recheckDelivery(deps.prisma) }
  }))
  app.post(path, (request, reply) => run(request, reply, true, async actor => {
    const input = parse(FinanceBankStartSchema, request.body, reply)
    const { entityRef, query } = readFinanceEntityQuery(request)
    if (!input || !parse(empty, query, reply)) return
    const view = await bankAccess(deps.prisma, actor, 'view')
    const link = await bankAccess(deps.prisma, actor, 'link')
    try {
      const external = actor.actionContext.uoaIdentity?.teamId
      const address = deps.teamHostBaseDomain && external ? await resolveTeamAppUrl(deps, external) : null
      const url = address ?? resolveAdminOrigin(deps.config)
      if (!url) throw new Error('Bank return address unavailable')
      const result = await startBankConnection(services, [view, link], input.id, url, input.bankId,
        { entityId: entityRef })
      return FinanceBankStartedSchema.parse(result)
    } finally { await view.recheckDelivery(deps.prisma); await link.recheckDelivery(deps.prisma) }
  }))
  for (const [action, execute] of [['finish', finishBankConnection], ['refresh', refreshBankConnection],
    ['disconnect', disconnectBank]] as const) {
    app.post(path + '/:id/' + action, (request, reply) => run(request, reply, 'empty', async actor => {
      const params = parse(FinanceBankIdSchema, request.params, reply)
      const { entityRef, query } = readFinanceEntityQuery(request)
      if (!params || !parse(empty, query, reply) || !parse(empty, request.body, reply)) return
      const view = await bankAccess(deps.prisma, actor, 'view')
      const write = await bankAccess(deps.prisma, actor, action === 'disconnect' ? 'revoke' : 'link')
      try {
        return FinanceBankActionResultSchema.parse(await execute(services, [view, write], params.id,
          { entityId: entityRef }))
      }
      finally { await view.recheckDelivery(deps.prisma); await write.recheckDelivery(deps.prisma) }
    }))
  }
}
