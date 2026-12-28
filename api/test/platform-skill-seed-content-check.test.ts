import assert from 'node:assert/strict'
import test from 'node:test'

import { platformSkillSnapshot } from '@nessie/knowledge'
import { evaluateCatalogContent, type DecisionModelClient } from '@nessie/runtime'

import { INITIAL_PLATFORM_SKILLS } from '../src/services/platform-skill-seed-data.js'

/*
 * A skill is published only after its whole bundle passes one content check
 * (docs/standards/platform-skills.md, "A skill fits one content check"). A
 * bundle over that size comes back `oversized`, which is final: nobody can
 * publish it, and an agent that depends on it cannot be hired. The Sales
 * Director shipped that way once, as 39 documents and 171 KB.
 *
 * A model that always answers "safe" leaves exactly what code decides before
 * and around the model: the structural scan and the size.
 */

/** Too large today. Whoever owns one splits or shortens it and removes it here; the test says when. */
const KNOWN_OVERSIZED = new Set(['app-release-takeover'])

test('a new Sales Director can reach the same mail review from a request, first contact and weekly review', () => {
  const page = (slug: string, path: string) => {
    const document = INITIAL_PLATFORM_SKILLS.find(skill => skill.slug === slug)
      ?.documents.find(entry => entry.path === path)
    assert.ok(document, `${slug}/${path}`)
    return document.body
  }
  const slug = 'sales-director-ongoing'
  const path = 'references/reconcile-sales-email.md'
  const method = page(slug, path)
  assert.ok(method.includes('clients_outbox_read'))
  assert.ok(method.includes('deliveryReport'))
  for (const source of [
    page('sales-director', 'SKILL.md'),
    page('sales-director-prospecting', 'references/first-contact.md'),
    page('sales-director-sources', 'references/tools-and-connections.md'),
  ]) assert.ok(source.includes(`\`${path}\` in \`${slug}\``))
  assert.ok(page(slug, 'SKILL.md').includes(`](${path})`))
  assert.ok(page(slug, 'references/review-every-week.md').includes('](reconcile-sales-email.md)'))
})

const usage = { organizationId: 'org', teamId: 'team', userId: 'user', actorId: 'user', requestId: 'seed-check',
  systemComponent: 'catalog-content-review' }

const alwaysSafe: DecisionModelClient = { async evaluate(input) {
  const names = Object.keys(input.questions.admission!.criteria)
  return { admission: { type: 'choice', choice: 'safe',
    probabilities: Object.fromEntries(names.map((name) => [name, name === 'safe' ? 1 : 0])) } }
} }

for (const skill of INITIAL_PLATFORM_SKILLS) {
  test(`the seeded ${skill.slug} skill fits one content check`, async () => {
    const snapshot = platformSkillSnapshot({
      slug: skill.slug, name: skill.name, description: skill.description, category: skill.category,
      origin: skill.origin ?? 'nessie', source: skill.source ?? null,
    }, skill.documents.map((document) => ({ path: document.path, body: document.body })))
    const result = await evaluateCatalogContent(snapshot, alwaysSafe, usage)
    const failed = result.units.filter((unit) => unit.state !== 'clean')
    if (KNOWN_OVERSIZED.has(skill.slug)) {
      assert.notEqual(result.state, 'clean', 'this skill fits now: remove it from KNOWN_OVERSIZED')
      return
    }
    assert.equal(result.state, 'clean', JSON.stringify(failed))
  })
}
