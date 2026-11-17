import assert from 'node:assert/strict'
import test from 'node:test'

import { NESSIE_RECRUIT_KEYS, PortableAgentSkillPolicySchema } from '@nessie/schemas'

import { findNessieRecruit, NESSIE_RECRUITS, recruitSkillPolicy } from '../src/index.js'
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
    assert.deepEqual(policy.selections, [{ loadMode: 'always', slug: recruit.skillSlug }])
  }
})
