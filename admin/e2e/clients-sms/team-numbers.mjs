import { agentId, teamId as agentTeamId } from './seed.mjs'

/** Team-owned number routing and prepaid calls share the same reset and revision checks. */
export const createTeamNumberApi = ({ error, numberById, requireRevision }) => {
  const prepaid = new Map()
  const fundingKeys = new Set()
  const handle = ({ parts, method, body, teamId, role, numbers }) => {
    const [, , , id, , numberId, action, step] = parts
    if (id !== teamId) throw error('Select this team before opening its numbers.', 403)
    if (action === 'agent-candidates') return { agents: [{ agentId, name: 'Alex · client assistant', visibility: 'team' }] }
    if (action === 'prepaid') {
      if (!['owner', 'admin'].includes(role)) throw error('Team management permission required.', 403)
      const number = numberById(numberId)
      if (number.teamId !== teamId) throw error('Number unavailable.', 404)
      if (step === 'reconcile') return { id: number.id, state: 'checked' }
      const funding = prepaid.get(number.id) ?? { incoming: 'unavailable', outgoing: 'unavailable', reservedCredits: null }
      if (method === 'GET') return funding
      requireRevision(number, body)
      if (!fundingKeys.has(body.idempotencyKey)) {
        funding.incoming = 'active'
        funding.outgoing = body.authorizeAgent ? 'active' : funding.outgoing
        funding.reservedCredits = String(Number(funding.reservedCredits ?? 0) + Number(body.reserveCredits))
        prepaid.set(number.id, funding)
        fundingKeys.add(body.idempotencyKey)
      }
      return { id: number.id, operationId: body.idempotencyKey, state: 'active' }
    }
    if (method === 'GET') return { businesses: [], applications: [], teams: [],
      numbers: numbers.filter((row) => row.teamId === teamId && row.status !== 'released')
        .map((row) => ({ ...row, canManage: ['owner', 'admin'].includes(role) })) }
    if (role !== 'owner' && role !== 'admin') throw error('Team management permission required.', 403)
    const number = numberById(numberId)
    if (number.teamId !== teamId) throw error('Number unavailable.', 404)
    requireRevision(number, body)
    if (body.agentId && (body.agentId !== agentId || teamId !== agentTeamId)) {
      throw error('This agent is not in the selected team.', 403)
    }
    if (action === 'voice-agent') {
      if (body.allowed && number.voiceCapable !== true) throw error('This number cannot receive calls.', 409)
      if (!body.allowed && body.agentId) throw error('Choose a valid call destination.', 400)
      if (body.allowed && !body.agentId && !number.personalOwnerSubject) {
        throw error('Choose a personal owner first.', 409)
      }
      number.voiceAllowed = body.allowed
      number.voiceAgentId = body.agentId
      number.voiceAgentName = body.agentId ? 'Alex · client assistant' : null
      number.voiceRevision = body.agentId ? (number.voiceRevision ?? -1) + 1 : null
      number.revision += 1
      return { id: number.id }
    }
    if (action === 'owner') {
      if (number.personalOwnerSubject && body.ownerSubject) {
        throw error('Remove the current owner first.', 409)
      }
      number.personalOwnerSubject = body.ownerSubject
      number.personalOwnerName = body.ownerSubject === 'alex-uoa-subject' ? 'Alex Example'
        : body.ownerSubject === 'sofia-uoa-subject' ? 'Sofia Rossi' : null
      number.agentId = null; number.agentName = null; number.automaticReplies = false
      number.voiceAllowed = false; number.voiceAgentId = null; number.voiceAgentName = null
      number.revision += 1
      return { id: number.id }
    }
    number.agentId = body.agentId
    number.agentName = body.agentId ? 'Alex · client assistant' : null
    number.automaticReplies = Boolean(body.mode === 'auto'
      && (body.agentId || number.personalOwnerSubject) && body.prepaidConsent)
    const funding = prepaid.get(number.id) ?? { incoming: 'unavailable', reservedCredits: null }
    funding.outgoing = (body.agentId || number.personalOwnerSubject) && body.prepaidConsent
      ? 'active' : 'revoked'
    prepaid.set(number.id, funding)
    number.revision += 1
    return { id: number.id }
  }
  return {
    handle,
    reset: () => { prepaid.clear(); fundingKeys.clear() },
  }
}
