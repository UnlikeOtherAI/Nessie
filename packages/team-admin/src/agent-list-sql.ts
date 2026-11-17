import { Prisma } from '@prisma/client'
import { agentReadSqlWhere } from '@nessie/db'
export { agentReadSqlWhere } from '@nessie/db'

export const agentListSqlWhere = (where: Prisma.AgentWhereInput): Prisma.Sql =>
  agentReadSqlWhere('Agent', 'a', where)
