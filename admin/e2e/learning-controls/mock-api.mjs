import { LearningEndpoints, RevisionSchema, DescriptorSchema, contentHash, procedureBundleHash } from '@remember-ninja/learning'
export const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const externalTeam = 'uoa-team-different-from-local-uuid'
const revision = (scope, number, descriptor, team = externalTeam) => {
  const value = { recordId: id(number), revisionId: id(number + 1), parentRevisionId: null,
    cohort: { scope, subject: scope === 'personal' ? 'uoa-person' : null, organizationId: 'uoa-org',
      teamId: team, agentId: id(5) }, teamId: team,
    role: 'procedure', state: 'active', support: 'supported', execution: 'passed', risk: 'read_only',
    markdown: `# ${descriptor}\n\nComplete instructions\n\n1. Open the catalogue.\n2. Check the final state.\n\n## Recovery\nClear stale filters.\n\nFINAL SECTION — do not truncate.`,
    descriptor, applicability: 'Catalogue navigation', manifest: null, evidence: [],
    canonicalHash: '', bundleHash: '', createdAt: 1, revalidateAfter: null, approvalRef: null }
  value.canonicalHash = contentHash(value.markdown); value.bundleHash = procedureBundleHash(value)
  return RevisionSchema.parse(value)
}
export const installMockApi = async context => {
  const personal = revision('personal', 10, 'Personal catalogue procedure')
  const shared = revision('shared', 20, 'Shared catalogue procedure')
  const revoked = { ...personal, recordId: id(30), revisionId: id(31), state: 'stale' }
  const later = revision('personal', 40, 'Later personal catalogue procedure')
  const sibling = revision('personal', 50, 'Other team private procedure', 'uoa-team-b')
  const state = { records: [personal, shared, revoked, later, sibling], active: personal.revisionId, staleEdit: false,
    selectedTeam: id(4), externalTeam,
    connection: 'ready', calls: [], errors: [], configurations: {
      personal: { scope: 'personal', teamId: id(4), mode: 'remember', processorId: null },
      shared: { scope: 'shared', teamId: id(4), mode: 'remember', processorId: null },
    } }
  await context.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname
    const body = request.method() === 'GET' ? null : request.postDataJSON()
    state.calls.push({ path, body, method: request.method() })
    const respond = data => route.fulfill({ json: { data } })
    const fail = (code, status = 503) => route.fulfill({ status, json: { error: { code, message: code } } })
    if (path === '/api/teams') return respond([{ id: id(4), name: 'Operations', externalTeamId: externalTeam },
      { id: id(6), name: 'Other team', externalTeamId: 'uoa-team-b' }])
    const operation = path.split('/').at(-1)
    if (operation === 'configuration') {
      const scope = body?.scope ?? url.searchParams.get('scope')
      if ((body?.teamId ?? url.searchParams.get('teamId')) !== state.selectedTeam) return fail('SELECT_MEMORY_TEAM', 403)
      if (body) state.configurations[scope] = body
      return respond({ configuration: { ...state.configurations[scope], teamId: state.selectedTeam }, canManage: true,
        identityReady: true, externalTeamId: state.externalTeam })
    }
    if (operation === 'check-connection') return state.connection === 'ready'
      ? respond({ ready: true, checkedAt: new Date().toISOString() }) : fail(state.connection, state.connection === 'learning_authority_denied' ? 403 : 503)
    if (operation === 'discover') {
      LearningEndpoints.discover.input.parse(body)
      return respond({ descriptors: state.records
        .filter(r => r.cohort.scope === body.scope && r.cohort.teamId === state.externalTeam
          && r.recordId !== revoked.recordId)
        .map(r => DescriptorSchema.parse({
          ...Object.fromEntries(Object.keys(DescriptorSchema.shape)
            .filter(k => k !== 'estimatedTokens').map(k => [k, r[k]])),
          estimatedTokens: 80,
        })) })
    }
    if (operation === 'inventory') {
      LearningEndpoints.inventory.input.parse(body)
      const records = state.records.filter(r => r.cohort.scope === body.scope && r.cohort.teamId === state.externalTeam)
      const start = body.cursor ? records.findIndex(r => r.revisionId === body.cursor) + 1 : 0
      const page = records.slice(start, start + 2)
      return respond(LearningEndpoints.inventory.output.parse({
        records: page.map(({ recordId, revisionId, cohort, state }) => ({ recordId, revisionId, cohort, state })),
        nextCursor: start + page.length < records.length ? page.at(-1).revisionId : null,
      }))
    }
    if (operation === 'materialise') {
      const found = state.records.find(r => r.revisionId === body.revisionId)
      if (!found || found.cohort.teamId !== state.externalTeam || found.recordId === revoked.recordId) return fail('source_denied', 403)
      return respond(LearningEndpoints.materialise.output.parse({ status: 'materialised', revision: found,
        dependencies: [], sourceGraph: [], estimatedTokens: 80 }))
    }
    if (operation === 'edit') {
      if (state.staleEdit) return fail('document_changed', 409)
      const parent = state.records.find(r => r.revisionId === body.expectedRevisionId)
      if (!parent) return fail('document_changed', 409)
      const next = { ...parent, revisionId: id(99), parentRevisionId: parent.revisionId,
        markdown: body.markdown, state: 'candidate', execution: 'untested', support: 'unverified' }
      next.canonicalHash = contentHash(next.markdown); next.bundleHash = procedureBundleHash(next)
      state.records = state.records.map(r => r === parent ? RevisionSchema.parse(next) : r)
      return respond(LearningEndpoints.admit.output.parse({ reviewId: body.requestId, idempotencyKey: body.requestId,
        epoch: 1, disposition: 'committed', revisionId: next.revisionId, contiguousThrough: 1, committedAt: 1,
        window: { streamId: 'edit', afterSequence: 0, throughSequence: 1, manifestHash: 'a'.repeat(64), policyVersion: 'edit' } }))
    }
    if (operation === 'forget') { state.records = state.records.filter(r => r.recordId !== body.recordId); return respond({ acknowledged: true }) }
    state.errors.push(`${request.method()} ${path}`)
    return fail('unexpected_mock_request', 500)
  })
  return state
}
