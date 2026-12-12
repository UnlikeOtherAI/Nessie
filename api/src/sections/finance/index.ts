import { registerFinanceRoutes } from '../../routes/finance.js'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps } = context
  registerFinanceRoutes(app, deps)
}
