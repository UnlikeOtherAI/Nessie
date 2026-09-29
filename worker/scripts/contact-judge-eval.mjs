#!/usr/bin/env node
// Manual real-model check for contact identities' name matching
// (docs/plans/2026-09-28-comms/contact-identities/suggestions.md §6.2, §6.6).
//
// It is manual on purpose, like the browser suites: it spends the
// deployment's inference and nothing in CI runs it. Two parts, each optional:
//
//   --calibrate  Embeds every name in worker/test/fixtures/contact-judge-names.json
//                with the deployment's embedding model, prints each fixture
//                pair's cosine distance beside the nearest distance between
//                names that belong to no common pair, and says whether one
//                NAME_SHORTLIST_MAX_DISTANCE puts every pair inside and every
//                unrelated pair outside — and, when one does, the midpoint.
//   --judge      Asks the deployment's model every judged pair with the judge's
//                own prompt and input shape, and prints its verdict beside the
//                expected one. Disagreement is reported, never a failure.
//
// Run from worker/ after `pnpm --filter @nessie/worker build`, with the
// deployment's NESSIE_MODEL_* / NESSIE_EMBEDDING_* configuration in the
// environment (a deployment that signs Ledger calls needs a direct provider
// key here, since this script has no signed-in person):
//   node scripts/contact-judge-eval.mjs --calibrate --judge
// Record a calibration in docs/standards/comms-contacts.md with the fixture it
// was made against.

import { readFileSync } from 'node:fs'

import { loadConfig } from '@nessie/config'
import { createModelClient } from '@nessie/runtime'
import { NAME_SHORTLIST_MAX_DISTANCE } from '@nessie/schemas'

import { CONTACT_JUDGE_PROMPT } from '../dist/control/comms-contact-judge.js'

const args = new Set(process.argv.slice(2))
const calibrate = args.has('--calibrate') || !args.has('--judge')
const judge = args.has('--judge')

const fixture = JSON.parse(readFileSync(new URL('../test/fixtures/contact-judge-names.json', import.meta.url), 'utf8'))
const config = loadConfig()
const client = createModelClient(config.model, { embedding: config.embedding })
const usage = {
  organizationId: '00000000-0000-4000-8000-000000000000',
  actorId: 'contact-judge-eval',
  actorType: 'system',
  systemComponent: 'comms-contact-judge-eval',
}

const cosineDistance = (a, b) => {
  let dot = 0
  let left = 0
  let right = 0
  for (let index = 0; index < a.length; index += 1) {
    dot += a[index] * b[index]
    left += a[index] * a[index]
    right += b[index] * b[index]
  }
  return 1 - dot / (Math.sqrt(left) * Math.sqrt(right))
}

const embeddedPairs = fixture.pairs.filter((pair) => pair.path !== 'none')

if (calibrate) {
  const names = [...new Set([
    ...embeddedPairs.flatMap((pair) => [pair.a.normalize('NFC').trim(), pair.b.normalize('NFC').trim()]),
    ...fixture.unrelated,
  ])]
  const vectors = new Map((await client.embedMany(names, { usage })).map((vector, index) => [names[index], vector]))
  const distance = (a, b) => cosineDistance(vectors.get(a.normalize('NFC').trim()), vectors.get(b.normalize('NFC').trim()))
  console.log(`embedding model: ${client.embeddingModel}`)
  console.log(`current NAME_SHORTLIST_MAX_DISTANCE: ${NAME_SHORTLIST_MAX_DISTANCE}\n`)
  let widestPair = 0
  for (const pair of embeddedPairs) {
    const d = distance(pair.a, pair.b)
    widestPair = Math.max(widestPair, d)
    console.log(`pair      ${d.toFixed(4)}  ${pair.a}  |  ${pair.b}  (${pair.path}, ${pair.expected})`)
  }
  // Unrelated: names from different fixture rows, and every unrelated name
  // against every fixture name. A name shared by two rows is not unrelated to
  // itself, so identical folded names are skipped.
  const rowOf = new Map()
  embeddedPairs.forEach((pair, index) => {
    for (const name of [pair.a, pair.b]) {
      const key = name.normalize('NFC').trim()
      rowOf.set(key, [...(rowOf.get(key) ?? []), index])
    }
  })
  let nearest = { d: Infinity, a: '', b: '' }
  const keys = [...vectors.keys()]
  for (let i = 0; i < keys.length; i += 1) {
    for (let j = i + 1; j < keys.length; j += 1) {
      const [a, b] = [keys[i], keys[j]]
      const rowsA = rowOf.get(a) ?? []
      const rowsB = rowOf.get(b) ?? []
      if (rowsA.some((row) => rowsB.includes(row))) continue
      if (a.toLowerCase() === b.toLowerCase()) continue
      const d = cosineDistance(vectors.get(a), vectors.get(b))
      if (d < nearest.d) nearest = { d, a, b }
    }
  }
  console.log(`\nwidest fixture pair:      ${widestPair.toFixed(4)}`)
  console.log(`nearest unrelated names:  ${nearest.d.toFixed(4)}  ${nearest.a}  |  ${nearest.b}`)
  if (widestPair < nearest.d) {
    const midpoint = Math.round(((widestPair + nearest.d) / 2) * 100) / 100
    console.log(`separable: every pair inside and every unrelated pair outside at ${midpoint}`)
  } else {
    console.log('not separable: no single distance puts every pair inside and every unrelated pair outside;')
    console.log('the limit of five nearest names per identity still bounds what reaches the judge')
  }
}

if (judge) {
  const side = (name, provider) => ({ names: [name.normalize('NFC').trim()], handles: [], providers: [provider], endpoints: ['Support'] })
  let disagreements = 0
  for (const pair of fixture.pairs.filter((row) => row.path === 'judge')) {
    const input = { a: side(pair.a, 'email'), b: side(pair.b, 'whatsapp') }
    let verdict
    try {
      const answer = await client.chatJson([
        { role: 'system', content: CONTACT_JUDGE_PROMPT },
        { role: 'user', content: JSON.stringify(input) },
      ], { maxTokens: 200, temperature: 0, usage })
      verdict = answer?.verdict ?? 'invalid'
    } catch (error) {
      verdict = `error: ${error instanceof Error ? error.message : String(error)}`
    }
    const agrees = verdict === pair.expected
    if (!agrees) disagreements += 1
    console.log(`${agrees ? 'agree   ' : 'DISAGREE'}  expected ${pair.expected.padEnd(8)} got ${verdict}  ${pair.a}  |  ${pair.b}`)
  }
  console.log(`\n${disagreements} disagreement(s) with what a person would say`)
}
