import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import {
  NESSIE_RECRUIT_ACCESS,
  NESSIE_RECRUIT_ACCESS_GRANTER,
  NESSIE_RECRUIT_ACCESS_TOOLS,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import {
  findNessieRecruit,
  mayGrantRecruitAccess,
  NESSIE_RECRUITS,
  recruitAccessHeld,
  recruitAccessOffers,
  recruitToolPolicy,
} from '../src/index.js'

/**
 * The access a recruit's job needs (docs/standards/nessie-recruits.md →
 * "Access"): each is real builtins granted where they are granted by hand, no
 * tool is in two, a hire never writes one, and who may grant it is the hand
 * path's answer.
 */

const definition = (toolId: string) => BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === toolId)

const actor = (userId: string, role: string): AuthorizedActionContext => ({
  actionContext: { requestId: 'recruit-access' },
  actor: { actorId: userId, actorType: 'user', roles: [role] },
  tenant: { organizationId: '00000000-0000-4000-8000-000000000001', projectId: null,
    teamId: '00000000-0000-4000-8000-000000000002' },
}) as AuthorizedActionContext

test('each access is real builtins, granted where the hand path grants them, with no tool in two', () => {
  const seen = new Map<string, string>()
  for (const access of NESSIE_RECRUIT_ACCESS) {
    for (const toolId of NESSIE_RECRUIT_ACCESS_TOOLS[access]) {
      const tool = definition(toolId)
      assert.ok(tool, `${toolId} is a builtin`)
      if (NESSIE_RECRUIT_ACCESS_GRANTER[access] === 'admin') {
        assert.equal(tool.requiresExplicitGrant, true, `${toolId} is an explicit grant, an admin's to give`)
      } else {
        assert.equal(tool.projectDelegatedOnly, true, `${toolId} is a lent board tool`)
        assert.notEqual(tool.requiresExplicitGrant, true)
      }
      assert.equal(seen.get(toolId), undefined, `${toolId} is in ${seen.get(toolId)} and ${access}`)
      seen.set(toolId, access)
    }
  }
})

test('each recruit declares what its job needs, and a hire grants none of it', () => {
  assert.deepEqual(findNessieRecruit('sales-director')?.access, [], 'the Sales Director keeps its own rows')
  assert.deepEqual(findNessieRecruit('basil')?.access, ['lists', 'calendar_read', 'browser'])
  assert.deepEqual(findNessieRecruit('tick')?.access, ['calendar_read', 'calendar_write', 'lists'])
  assert.deepEqual(findNessieRecruit('clip')?.access, ['browser', 'email_read'])
  assert.deepEqual(findNessieRecruit('atlas')?.access, ['browser', 'email_subscribers'])
  for (const key of ['digit', 'lingo', 'atom', 'sage', 'coach'] as const) {
    assert.deepEqual(findNessieRecruit(key)?.access, [], `${key} talks and reads photos only`)
  }
  const accessTools = new Set(Object.values(NESSIE_RECRUIT_ACCESS_TOOLS).flat())
  for (const recruit of NESSIE_RECRUITS) {
    const policy = recruitToolPolicy(recruit) ?? {}
    assert.equal(Object.keys(policy).some((toolId) => accessTools.has(toolId)), false,
      `${recruit.key}'s hire writes no access tool, on or off`)
  }
  // Basil keeps the Meals note, Tick the Family week note and Atlas the Holidays note.
  for (const key of ['basil', 'tick', 'clip', 'atlas'] as const) {
    const policy = recruitToolPolicy(findNessieRecruit(key)!) ?? {}
    for (const toolId of ['kb_search', 'kb_list', 'kb_draft_write']) {
      assert.notEqual(policy[toolId], false, `${key} keeps ${toolId}`)
    }
  }
})

test('held is every tool of the access, read as the worker reads it', () => {
  assert.equal(recruitAccessHeld({ browser_open: true }, 'browser'), true)
  assert.equal(recruitAccessHeld({ browser_open: false }, 'browser'), false)
  const lists = Object.fromEntries(NESSIE_RECRUIT_ACCESS_TOOLS.lists.map((toolId) => [toolId, true]))
  assert.equal(recruitAccessHeld(lists, 'lists'), true)
  assert.equal(recruitAccessHeld({ ...lists, ticket_transition: false }, 'lists'), false, 'all of it, or not held')
  assert.equal(recruitAccessHeld(null, 'calendar_read'), false)
})

test('who may grant: an admin anything, the agent’s owner its lists, anyone else nothing', () => {
  const owned = { ownerUserId: 'adder' }
  assert.equal(mayGrantRecruitAccess(actor('parent', 'admin'), owned, 'browser'), true)
  assert.equal(mayGrantRecruitAccess(actor('adder', 'member'), owned, 'lists'), true)
  assert.equal(mayGrantRecruitAccess(actor('adder', 'member'), owned, 'calendar_read'), false)
  assert.equal(mayGrantRecruitAccess(actor('grandad', 'member'), owned, 'lists'), false)
  const basil = findNessieRecruit('basil')!
  assert.deepEqual(recruitAccessOffers(basil, actor('adder', 'member'), true), [
    { access: 'lists', canGrant: true }, { access: 'calendar_read', canGrant: false },
    { access: 'browser', canGrant: false },
  ])
  assert.deepEqual(recruitAccessOffers(basil, actor('parent', 'owner'), true).map((offer) => offer.canGrant),
    [true, true, true])
  assert.deepEqual(recruitAccessOffers(basil, actor('parent', 'owner'), false).map((offer) => offer.canGrant),
    [false, false, false], 'no hire, nothing granted with it')
})
