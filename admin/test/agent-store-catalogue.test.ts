import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  AGENT_STORE_CATEGORIES,
  AGENT_STORE_DETECTORS,
  AGENT_STORE_DOCUMENT_REFUSALS,
  AGENT_STORE_ERROR_CODES,
  AGENT_STORE_GATE_BLOCKERS,
  AGENT_STORE_GRANT_NEEDS,
  AGENT_STORE_PREPARE_FAILURES,
} from '@nessie/schemas'

import { findingSentenceKey } from '../src/components/features/agent-store/publish/publish-view.js'

/**
 * The store's sentences are looked up by values the server sends — a refusal
 * code, a detector, a category, a grant. A value with no sentence would put a
 * raw key on screen, and only at the moment something went wrong; so every
 * value the contract can send has its sentence, in every language.
 */

const LOCALES = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es'] as const

type Catalogue = Record<string, Record<string, string>>

const catalogue = (locale: string): Catalogue => JSON.parse(readFileSync(
  new URL(`../src/i18n/locales/${locale}/agentStore.json`, import.meta.url),
  'utf8',
)) as Catalogue

/** A sentence, or its plural forms. */
const has = (section: Record<string, string> | undefined, key: string): boolean =>
  section !== undefined && (typeof section[key] === 'string' || typeof section[`${key}_other`] === 'string')

const missing = (section: Record<string, string> | undefined, keys: readonly string[]): string[] =>
  keys.filter((key) => !has(section, key))

for (const locale of LOCALES) {
  const entries = catalogue(locale)

  test(`${locale}: every refusal code has its sentence`, () => {
    assert.deepEqual(missing(entries.errors, AGENT_STORE_ERROR_CODES), [])
  })

  test(`${locale}: every detector has its sentence, for each person who can read it`, () => {
    const keys = AGENT_STORE_DETECTORS.flatMap((detector) =>
      (['publisher', 'reviewer', 'reader'] as const).map((voice) => findingSentenceKey(detector, voice)))
    assert.deepEqual(missing(entries.finding, [...new Set(keys)]), [])
  })

  test(`${locale}: a reader of a listing is never shown the name that matched`, () => {
    const readerOnly = Object.entries(entries.finding ?? {}).filter(([key]) => key.endsWith('_reader'))
    assert.equal(readerOnly.length, 2)
    for (const [key, sentence] of readerOnly) assert.equal(sentence.includes('{{match}}'), false, key)
  })

  test(`${locale}: every category and every grant has its name`, () => {
    assert.deepEqual(missing(entries.category, AGENT_STORE_CATEGORIES), [])
    assert.deepEqual(missing(entries.grant, AGENT_STORE_GRANT_NEEDS), [])
  })

  test(`${locale}: every reason a preparation can fail or a gate can hold has its words`, () => {
    const publish = entries.publish
    const failureKey: Record<(typeof AGENT_STORE_PREPARE_FAILURES)[number], string> = {
      agent_gone: 'failureAgentGone',
      internal: 'failureInternal',
      model_unavailable: 'failureModel',
      over_limit: 'failureLimit',
      source_unreadable: 'failureSource',
    }
    const blockerKey: Record<(typeof AGENT_STORE_GATE_BLOCKERS)[number], string> = {
      audience_not_allowed: 'gateAudience',
      findings_to_decide: 'gateToDecide',
      findings_to_fix: 'gateToFix',
      listing_incomplete: 'gateListing',
      still_preparing: 'gateStillPreparing',
      unchecked_items: 'gateUnchecked',
    }
    const refusalKey: Record<(typeof AGENT_STORE_DOCUMENT_REFUSALS)[number], string> = {
      not_text: 'refusalNotText',
      private_source: 'refusalPrivateSource',
      too_large: 'refusalTooLarge',
    }
    assert.deepEqual(missing(publish, AGENT_STORE_PREPARE_FAILURES.map((failure) => failureKey[failure])), [])
    assert.deepEqual(missing(publish, AGENT_STORE_GATE_BLOCKERS.map((blocker) => blockerKey[blocker])), [])
    assert.deepEqual(missing(publish, AGENT_STORE_DOCUMENT_REFUSALS.map((refusal) => refusalKey[refusal])), [])
  })
}

test('no sentence promises what the checks cannot: nothing is called safe or guaranteed', () => {
  const flat = (value: unknown): string[] =>
    typeof value === 'string' ? [value] : Object.values(value as Record<string, unknown>).flatMap(flat)
  const sentences = flat(catalogue('en-GB'))
  const promising = sentences.filter((sentence) =>
    /\b(safe|secure|trusted|verified)\b/i.test(sentence)
    || (/\bguarantee/i.test(sentence) && !/\bnot a guarantee\b/i.test(sentence)))
  assert.deepEqual(promising, [])
})
