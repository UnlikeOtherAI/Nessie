export function createPublishFixtures({ id, date, agent }) {
  const publication = '/api/v1/agents/' + agent.id + '/store'
  const path = '/api/v1/agents/agent-store/versions/' + id(80)
  const listing = { name: agent.name, summary: 'Illustrations', role: 'Illustrator',
    description: 'Prepares illustrations.', category: 'support', changeNote: null }
  const audiences = ['team', 'organization']
  const inventory = {
    nextVersion: 1, listing: { ...listing, audience: 'team', showPublisher: true },
    organizationName: 'Sample studio', teamName: 'Studio', hasPicture: true, checklists: [], memories: [], schedules: [],
    documents: [
      { id: id(81), role: 'procedure', title: 'Steps', defaultOn: true, selectable: true, refusal: null, updatedAt: date },
      { id: id(82), role: 'knowledge', title: 'Customer file', defaultOn: false, selectable: false, refusal: 'private_source' },
    ], staying: { files: 0, memories: 0, privateDocuments: 1 },
  }
  const removed = { people: 1, organisations: 0, links: 0, numbers: 0, other: 0 }
  const finding = { id: 'studio', requirement: 'decide', match: 'Art', line: 1, start: 6, end: 9,
    decision: null, detector: 'private.possible', rationale: 'This may be a team name.' }
  const item = { id: id(83), kind: 'document', title: 'Steps', state: 'checked', position: 1, edited: false,
    removed, findings: [finding], included: true, canExclude: true }
  const version = { id: id(80), agentId: agent.id, agentName: agent.name, audience: 'team', audiences,
    slug: 'illustrator', listing, items: [item], number: 1, removed, status: 'draft', submittedAt: date }
  const fixture = { active: false, allowed: false, inventoryReads: 0, draft: null, writes: [], item: item.id, respond }
  function respond(request, result) {
    const { pathname } = new URL(request.url())
    if (pathname === publication) return result({
      publishable: fixture.allowed, notPublishableReason: fixture.allowed ? null : 'not_yours_to_edit',
      audiences, openVersion: fixture.draft ? { id: version.id, number: 1, status: version.status } : null,
    })
    if (pathname === publication + '/inventory') {
      fixture.inventoryReads++
      return result(inventory)
    }
    if (pathname === publication + '/versions' && request.method() === 'POST') {
      fixture.draft = request.postDataJSON()
      version.listing = fixture.draft.listing
      return result({ id: version.id })
    }
    if (pathname === path) {
      const ready = !!finding.decision
      return result({ ...version, gate: { ready, toFix: 0, toDecide: ready ? 0 : 1,
        unchecked: 0, blockers: ready ? [] : ['findings_to_decide'] } })
    }
    if (pathname === path + '/items/' + item.id) return result({ id: item.id,
      preparedText: 'Check Art.', sourceText: 'Check Art with Jo.', findings: [finding] })
    if (pathname === path + '/findings/studio/decision' && request.method() === 'PUT') {
      const { keep } = request.postDataJSON()
      fixture.writes.push({ keep })
      finding.decision = keep ? { keptAt: date, byViewer: true } : null
      return result({})
    }
    if (pathname === path + '/take-back' && request.method() === 'POST') {
      fixture.writes.push('take-back')
      version.status = 'draft'
      return result({})
    }
  }
  return fixture
}
