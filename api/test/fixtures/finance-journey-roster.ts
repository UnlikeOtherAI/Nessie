import type { PinnedFetch } from '@nessie/runtime'
import type { createFinanceHumanAuthority } from '../finance-authority.fixture.js'
import { installFixtureUoaEnvironment } from './uoa-assurance-fixture.js'

type Human = Awaited<ReturnType<typeof createFinanceHumanAuthority>>

/** The journey's two signed UOA people have a roster only in their selected team. */
export function openJourneyRoster(operator: Human, employee: Human) {
  const { organizationId, teamId } = operator.identity
  if (!organizationId || !teamId || employee.identity.organizationId !== organizationId
    || employee.identity.teamId !== teamId) {
    throw new Error('The Finance journey roster requires two people in the same selected UOA team')
  }
  const path = '/org/organisations/' + encodeURIComponent(organizationId)
    + '/teams/' + encodeURIComponent(teamId) + '/members'
  const people = [{ human: operator, name: 'Finance test operator' }, { human: employee, name: 'Finance test employee' }]
  const current = (human: Human) => human.state.active && human.identity.organizationId === organizationId
    && human.identity.teamId === teamId && human.state.teamIds.includes(teamId)
  const fetchImpl: PinnedFetch = async (url, init) => {
    if (url.pathname !== path || init?.method !== 'GET') return new Response(null, { status: 404 })
    try {
      const assertion = new Headers(init.headers).get('x-uoa-subject-assertion') ?? ''
      const claims: unknown = JSON.parse(Buffer.from(assertion.split('.')[1] ?? '', 'base64url').toString())
      if (!claims || typeof claims !== 'object' || !('sub' in claims) || !('exp' in claims)) {
        return new Response(null, { status: 403 })
      }
      const caller = people.find(({ human }) => human.identity.subject === claims.sub)
      if (!caller || !current(caller.human) || typeof claims.exp !== 'number'
        || claims.exp <= Date.now() / 1000) return new Response(null, { status: 403 })
      if (caller.human.state.unavailable) return new Response(null, { status: 503 })
      caller.human.verifyRequest(url, init)
    } catch { return new Response(null, { status: 403 }) }
    const subjects = url.searchParams.get('subject_ids')?.split(',')
    const data = people.filter(({ human }) => current(human) && (!subjects || subjects.includes(human.identity.subject))).map(({ human, name }) => ({
      subject: human.identity.subject, orgRole: human.state.role, teamRole: human.state.teamRoles[teamId],
      status: 'ACTIVE', displayName: name,
    }))
    return Response.json({ data, total: data.length, meta: { hasMore: false } })
  }
  return { transport: { fetchImpl, resolveHost: async () => ['93.184.216.34'] },
    close: installFixtureUoaEnvironment(operator.settings) }
}
