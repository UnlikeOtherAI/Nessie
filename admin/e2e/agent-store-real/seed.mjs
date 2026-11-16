import { seedDefaultPolicies } from '../../../api/src/services/policy-seed.ts'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { call } from './http.mjs'

export const PROCEDURE = 'Before handing work over, compare the acceptance checklist with the completed work, then explain any remaining gap.'
export const INSTRUCTIONS = 'You help people finish their work carefully and explain each next action clearly.'
export const RULES = 'Use short paragraphs. Ask when a necessary detail is missing. Show the evidence for completed work.'
export const DOCUMENT = '<p>Compare what was requested with what was delivered. List any outstanding action.</p>'

export const switchTo = (token, scope) => call('/api/auth/switch-context', {
  body: scope, method: 'POST', token,
}).then((session) => session.token)

// The suite uses a throwaway local database with no IdP. These people and
// tenancy rows are test prerequisites, never a UOA identity mirror.
export const person = async (prisma, scope, role, label, superAdmin = false) => {
  const password = randomBytes(24).toString('hex')
  const salt = randomBytes(16).toString('hex')
  const user = await prisma.user.create({ data: { displayName: label,
    email: `${randomUUID()}@store-e2e.invalid`, superAdmin,
    passwordHash: `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}` } })
  await prisma.organizationMember.create({ data: { organizationId: scope.organizationId, role, userId: user.id } })
  await prisma.teamMember.create({ data: { teamId: scope.teamId, role, userId: user.id } })
  await prisma.projectMember.create({ data: { projectId: scope.projectId, role, userId: user.id } })
  const session = await call('/api/auth/session', { body: { email: user.email, password }, method: 'POST' })
  return { id: user.id, token: await switchTo(session.token, scope) }
}

export const tenancy = async (prisma, organizationId, label) => {
  const project = await prisma.project.create({ data: { name: `${label} project`, organizationId } })
  const team = await prisma.team.create({ data: { name: label, projectId: project.id } })
  await prisma.project.update({ data: { teamId: team.id }, where: { id: project.id } })
  return { organizationId, projectId: project.id, teamId: team.id }
}

export const sourceAgent = async (prisma, scope, ownerToken) => {
  // On the organisation's models an agent names a level, never a model (AGENT_MODEL_TIER_REQUIRED).
  const agent = await call('/api/agents', { body: { modelTier: 'medium', name: 'Work Handover',
    speakingStyle: RULES, systemPrompt: INSTRUCTIONS, visibility: 'team' },
  method: 'POST', token: ownerToken })
  // Inventory provisions the canonical instructions through the real API.
  await call(`/api/agents/${agent.id}/store/inventory`, { token: ownerToken })
  const space = await prisma.knowledgeSpace.findFirstOrThrow({ where: { ownerAgentId: agent.id } })
  const page = await prisma.knowledgePage.create({ data: { createdBy: (await call('/api/auth/me',
    { token: ownerToken })).user.id, documentRole: 'procedure', kind: 'document',
  organizationId: scope.organizationId, projectId: space.projectId, teamId: scope.teamId,
  spaceId: space.id, status: 'draft', title: 'Handover method' } })
  const version = await prisma.knowledgePageVersion.create({ data: { authorId: agent.id, authorType: 'agent',
    body: DOCUMENT,
    pageId: page.id, versionNumber: 1 } })
  await prisma.knowledgePage.update({ data: { publishedVersionId: version.id, status: 'published' },
    where: { id: page.id } })
  const thought = await prisma.thought.create({ data: { audienceId: scope.teamId, audienceType: 'team',
    content: PROCEDURE, contentHash: createHash('sha256').update(PROCEDURE).digest('hex'), importance: 0.9,
    metadata: { kind: 'procedure', memory_origin: 'post_run_consolidation', source_run_id: randomUUID(),
      source_message_ids: [], team_shared: true }, organizationId: scope.organizationId, ownerId: agent.id,
    ownerType: 'agent', projectId: scope.projectId, teamId: scope.teamId, visibility: 'team' } })
  const schedule = await prisma.agentTrigger.create({ data: { agentId: agent.id,
    config: { interval_minutes: 1440, prompt: 'Review the handover checklist and explain remaining actions.' },
    enabled: false, name: 'Daily handover', status: 'paused', type: 'interval' } })
  const inventory = await call(`/api/agents/${agent.id}/store/inventory`, { token: ownerToken })
  assert.ok(inventory.documents.some((row) => row.id === page.id && row.selectable))
  assert.ok(inventory.memories.some((row) => row.id === thought.id))
  assert.ok(inventory.schedules.some((row) => row.id === schedule.id && row.selectable))
  return { ...agent, documentId: page.id, memoryId: thought.id, scheduleId: schedule.id }
}

export const bootstrapPolicies = async (prisma, organizationId, createdBy) =>
  prisma.$transaction((tx) => seedDefaultPolicies(tx, organizationId, createdBy))
