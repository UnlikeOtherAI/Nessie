import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { NESSIE_RECRUIT_KEYS, PortableAgentSkillPolicySchema } from '@nessie/schemas'

import {
  findNessieRecruit,
  NESSIE_RECRUITS,
  nessieRecruitsOfferedIn,
  personalAssistantInstructionsFor,
  recruitSkillPolicy,
  recruitToolPolicy,
} from '../src/index.js'
import { recruitPortraitPath, recruitStockPortrait } from '../src/agent-portrait-stock.js'
import { FAMILY_ASSISTANT_HOUSEHOLD_ADDENDUM } from '../src/recruits/family/assistant-instructions.js'
import * as atlas from '../src/recruits/family/atlas-instructions.js'
import * as atom from '../src/recruits/family/atom-instructions.js'
import * as basil from '../src/recruits/family/basil-instructions.js'
import * as clip from '../src/recruits/family/clip-instructions.js'
import * as coach from '../src/recruits/family/coach-instructions.js'
import * as digit from '../src/recruits/family/digit-instructions.js'
import * as lingo from '../src/recruits/family/lingo-instructions.js'
import * as sage from '../src/recruits/family/sage-instructions.js'
import * as tick from '../src/recruits/family/tick-instructions.js'
import {
  SALES_DIRECTOR_INSTRUCTIONS,
  SALES_DIRECTOR_NAME,
  SALES_DIRECTOR_PAGE_SKILL_SLUGS,
  SALES_DIRECTOR_PERSONALITY,
  SALES_DIRECTOR_ROLE,
  SALES_DIRECTOR_SKILL_SLUG,
} from '../src/recruits/sales-director-instructions.js'

/** The registry is the wire's list, and the Sales Director is its instruction file, word for word. */

test('every recruit key on the wire has a definition, and nothing else does', () => {
  assert.deepEqual(NESSIE_RECRUITS.map((recruit) => recruit.key).sort(), [...NESSIE_RECRUIT_KEYS].sort())
  assert.equal(findNessieRecruit('no-such-recruit'), null)
})

test('the Sales Director is defined by its instruction file as written', () => {
  const recruit = findNessieRecruit('sales-director')
  assert.ok(recruit)
  assert.equal(recruit.name, SALES_DIRECTOR_NAME)
  assert.equal(recruit.role, SALES_DIRECTOR_ROLE)
  assert.equal(recruit.instructions, SALES_DIRECTOR_INSTRUCTIONS)
  assert.equal(recruit.personality, SALES_DIRECTOR_PERSONALITY)
  assert.equal(recruit.skillSlug, SALES_DIRECTOR_SKILL_SLUG)
  assert.deepEqual(recruit.pageSkillSlugs, SALES_DIRECTOR_PAGE_SKILL_SLUGS)
  assert.equal(recruit.pageSkillSlugs.length, 10)
  assert.ok(recruit.pageSkillSlugs.every((slug) => slug.startsWith(`${SALES_DIRECTOR_SKILL_SLUG}-`)),
    'a search for the index skill\'s name finds every page skill')
})

test('a recruit reads its own skill at the start of every task and keeps every other published skill', () => {
  for (const recruit of NESSIE_RECRUITS) {
    const policy = PortableAgentSkillPolicySchema.parse(recruitSkillPolicy(recruit))
    assert.equal(policy.mode, 'all_published')
    assert.deepEqual(policy.selections, recruit.skillSlug ? [{ loadMode: 'always', slug: recruit.skillSlug }] : [])
  }
})

test('the work recruit is offered in work teams and every family helper in families only', () => {
  assert.deepEqual(nessieRecruitsOfferedIn('work').map((recruit) => recruit.key), ['sales-director', 'advertising-agent'])
  assert.deepEqual(nessieRecruitsOfferedIn('family').map((recruit) => recruit.key),
    ['digit', 'lingo', 'atom', 'sage', 'coach', 'basil', 'tick', 'clip', 'atlas'])
})

const FAMILY_TEXTS = [
  ['digit', digit, 'DIGIT'], ['lingo', lingo, 'LINGO'], ['atom', atom, 'ATOM'], ['sage', sage, 'SAGE'],
  ['coach', coach, 'COACH'], ['basil', basil, 'BASIL'], ['tick', tick, 'TICK'], ['clip', clip, 'CLIP'],
  ['atlas', atlas, 'ATLAS'],
] as const

test('each family helper is its instruction file as written, offered to whom the file says', () => {
  for (const [key, module, prefix] of FAMILY_TEXTS) {
    const text = module as unknown as Record<string, unknown>
    const recruit = findNessieRecruit(key)
    assert.ok(recruit, key)
    assert.equal(text[`${prefix}_KEY`], key)
    assert.equal(recruit.interface, text[`${prefix}_AUDIENCE`])
    assert.equal(recruit.name, text[`${prefix}_NAME`])
    assert.equal(recruit.role, text[`${prefix}_ROLE`])
    assert.equal(recruit.instructions, text[`${prefix}_INSTRUCTIONS`])
    assert.equal(recruit.personality, text[`${prefix}_PERSONALITY`])
    assert.equal(recruit.skillSlug, text[`${prefix}_SKILL_SLUG`])
    assert.deepEqual(recruit.pageSkillSlugs, [])
    assert.deepEqual(recruit.setupSteps, [])
    assert.equal(recruit.minimumAge, text[`${prefix}_MINIMUM_AGE`] ?? null)
    assert.equal(recruit.offeredTo, text[`${prefix}_FOR`] === 'children' ? 'supervised' : 'adults')
  }
})

test('a family helper\'s portrait is the picture the family sees, in every style, Custom included', async () => {
  for (const [key] of FAMILY_TEXTS) {
    const stock = recruitStockPortrait(key, { custom: 'tiny felt puppets', preset: 'custom' })
    assert.ok(stock, key)
    assert.deepEqual(stock.style, { preset: 'little-nessies' })
    assert.equal(recruitStockPortrait(key, { preset: 'woodland-guides' })?.style.preset, 'little-nessies')
    const shown = await readFile(fileURLToPath(new URL(`../../../admin/public/family/helpers/${key}-512.webp`,
      import.meta.url)))
    assert.ok((await readFile(recruitPortraitPath(key, null))).equals(shown),
      `${key}: assets/recruit-portraits/${key}/portrait.webp must equal admin/public/family/helpers/${key}-512.webp`)
  }
  assert.equal(recruitStockPortrait('sales-director', { custom: 'tiny felt puppets', preset: 'custom' }), null,
    'a work recruit in Custom is still drawn per hire')
})

test('a helper keeps the tools of its job and is never written an explicit grant', () => {
  const explicit = BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.requiresExplicitGrant).map((tool) => tool.id)
  assert.equal(recruitToolPolicy(findNessieRecruit('sales-director')!), undefined, 'the work recruit: defaults')
  for (const [key] of FAMILY_TEXTS) {
    const policy = recruitToolPolicy(findNessieRecruit(key)!)
    assert.ok(policy, key)
    assert.equal(explicit.some((id) => id in policy), false, key)
    assert.equal(Object.values(policy).every((value) => value === false), true, key)
    assert.equal('attachment_read' in policy, false, `${key} reads a photo`)
    assert.equal('skill_read' in policy, false, `${key} reads its method`)
  }
  const tutor = recruitToolPolicy(findNessieRecruit('digit')!)!
  assert.equal(tutor.web_search, false, 'a tutor does not search the web')
  assert.equal(tutor.kb_search, false)
  assert.equal(recruitToolPolicy(findNessieRecruit('clip')!)!.kb_search, undefined, 'Clip reads the family notes')
  assert.equal(recruitToolPolicy(findNessieRecruit('basil')!)!.web_search, undefined, 'Basil looks up a shop')
  assert.equal(recruitToolPolicy(findNessieRecruit('tick')!)!.schedule_message, undefined, 'Tick reminds people')
})

test('only a family\'s Personal Assistant is Nessie with the household instructions', () => {
  assert.equal(personalAssistantInstructionsFor('work'), null)
  assert.deepEqual(personalAssistantInstructionsFor('family'),
    { addendum: FAMILY_ASSISTANT_HOUSEHOLD_ADDENDUM, name: 'Nessie' })
})
