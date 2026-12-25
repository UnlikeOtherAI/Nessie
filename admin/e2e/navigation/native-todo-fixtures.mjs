export function createTodoFixtures({ agent, id, date, user }) {
  const path = '/api/v1/agents/' + agent.id
  const triggers = '/api/v1/workflows/agents/' + agent.id + '/triggers'
  const dm = id(60)
  const team = '44444444-4444-4444-8444-444444444444'
  const organizationId = '22222222-2222-4222-8222-222222222222'
  const shared = { createdAt: date, updatedAt: date, teamId: team, teamName: 'Delivery', organizationId,
    projectId: id(77), projectName: 'Proofs', viewerCanManage: true, viewerCanManageAgents: true, viewerIsMember: true,
    memberRole: 'owner', visibility: 'private' }
  const channels = [
    { ...shared, id: id(61), label: 'Shared room', type: 'standard', defaultThreadId: id(62) },
    { ...shared, id: dm, label: 'Studio', type: 'dm', defaultThreadId: id(63) },
    { ...shared, id: id(64), label: 'A group', type: 'dm', isGroupDm: true, defaultThreadId: id(65) },
    { ...shared, id: id(66), label: 'Other person', type: 'dm', dmUserId: id(67), defaultThreadId: id(68) },
  ]
  const base = { organizationId, agentId: agent.id, visibility: 'private', createdAt: date, updatedAt: date,
    createdByUserId: user }
  const step = { key: 'check', title: 'Review', instructions: 'Read the draft.' }
  const todo = { ...base, id: id(69), title: 'Review a draft', status: 'open', threadId: null, activeRunId: null,
    steps: [{ ...step, id: id(70), status: 'pending', note: 'Before lunch.' }] }
  const template = { ...base, id: id(71), name: 'Proofread', description: 'Check for errors.', status: 'active',
    authorType: 'user', steps: [step], version: 2 }
  const changes = []
  const respond = (request, result) => {
    const { pathname, searchParams } = new URL(request.url())
    if (pathname === '/api/v1/agents' && searchParams.get('scope') === 'all') {
      return result([{ ...agent, channelIds: channels.map(row => row.id) }])
    }
    if (pathname === '/api/v1/messaging/channels') return result(channels)
    const instance = path + '/todos/' + todo.id
    const card = path + '/todo-templates/' + template.id
    if (request.method() === 'GET') {
      if (pathname === instance) return result(todo)
      if (pathname === card) return result(template)
      if (pathname === triggers || pathname === '/api/v1/workflows/approvals') return result([])
      return
    }
    if (![instance + '/steps/check', instance + '/run', instance + '/cancel', card, triggers,
      path + '/todos', path + '/todo-templates', card + '/archive'].includes(pathname)) return
    const body = request.postDataJSON()
    changes.push({ path: pathname, body })
    if (pathname === card) {
      Object.assign(template, body, { version: template.version + 1 })
      return result(template)
    }
    if (pathname === instance + '/steps/check') todo.steps[0].status = body.status
    if (pathname === instance + '/cancel') todo.status = 'cancelled'
    return result(pathname === path + '/todo-templates' ? template : todo)
  }
  return { respond, dm, todo, template, changes }
}
