import type { Pool } from 'pg'
import { liveTeamAdmissionFixture } from '../../../runtime/test/helpers/live-team-admission-fixture.js'

type QueryResult = {
  rowCount?: number | null
  rows: Record<string, unknown>[]
}

export const createSearchPoolStub = (
  handler: (sql: string, params: unknown[] | undefined) => QueryResult | Promise<QueryResult>,
): Pool => {
  const client = {
    query: async (sql: string, params?: unknown[]) => handler(sql, params),
    release: () => undefined,
  }

  return { connect: async () => client } as unknown as Pool
}

export const searchAuthority = (principalId: string) => liveTeamAdmissionFixture(false, {
  organizationId: '33333333-3333-3333-3333-333333333333',
  teamId: '33333333-3333-4333-8333-333333333335',
  principalId,
})
