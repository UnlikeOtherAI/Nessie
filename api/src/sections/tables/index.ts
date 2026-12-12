import { registerTablesRoutes } from '../../routes/tables/index.js'
import { registerTableTransferRoutes } from '../../routes/tables/transfer.js'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps } = context
  registerTableTransferRoutes(app, deps)
  registerTablesRoutes(app, deps)
}
