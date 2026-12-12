import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { URL, fileURLToPath } from 'node:url'

// The iPhone's companion cards are Swift, so these checks read the sources: the six components must be
// answered by the interactive dispatcher, each must say its words in every language the app ships, and
// the decisions behind them must stay a Foundation-only file the host check compiles.
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const ios = (name: string) => read(`../../modules/nessie-chat/ios/${name}`)
const schemas = (name: string) => read(`../../../packages/schemas/src/${name}`)

const COMPONENTS = ['Research', 'ResearchNotice', 'WorkflowRun', 'Outcome', 'ConnectComms', 'ConnectEmail']
const FILES = [
  'NativeCompanionSupport.swift', 'NativeResearchActions.swift', 'NativeOutcomeCard.swift',
  'NativeWorkflowRunCard.swift', 'NativeConnectCards.swift',
]
const LANGUAGES = ['cs', 'de', 'en', 'en-GB', 'en-US', 'es', 'fr', 'it']

const dispatcher = ios('NativeInteractiveChatCard.swift')
const handled = [...dispatcher.slice(dispatcher.indexOf('static let handles'), dispatcher.indexOf(']', dispatcher.indexOf('static let handles')))
  .matchAll(/"([A-Za-z]+)"/g)].map(match => match[1])

test('the companion components are names of the web catalogue', () => {
  const wire = schemas('chat-surface-wire.ts')
  for (const name of COMPONENTS) assert.ok(wire.includes(`'${name}'`) || wire.includes(`"${name}"`), name)
})

test('the interactive dispatcher answers every companion component exactly once', () => {
  for (const name of COMPONENTS) {
    assert.equal(handled.filter(entry => entry === name).length, 1, `${name} is listed once in handles`)
    assert.ok(dispatcher.includes(`case "${name}":`), `${name} has a case`)
  }
})

test('every companion file exists and none draws a card body the display cards already own', () => {
  for (const file of FILES) assert.ok(existsSync(fileURLToPath(new URL(`../../modules/nessie-chat/ios/${file}`, import.meta.url))), file)
  assert.ok(!ios('NativeDisplayCards.swift').includes('case "Research":'))
  assert.ok(ios('NativeResearchActions.swift').includes('ResearchRunSummary(run: run)'))
})

test('the decisions are Foundation only so a host can compile them', () => {
  const plans = ios('NativeCompanionPlans.swift')
  assert.match(plans, /^import Foundation\s/)
  assert.ok(!/import (SwiftUI|UIKit)/.test(plans))
  // No second declaration of what the display cards already add to ChatValue.
  assert.ok(!/extension ChatValue/.test(plans))
})

test('a press is the server\'s call: nothing is offered from a copied entitlement', () => {
  const research = ios('NativeResearchActions.swift')
  const plans = ios('NativeCompanionPlans.swift')
  assert.ok(plans.includes('run["viewer"]["canRetryDelivery"]'))
  assert.ok(plans.includes('run["viewer"]["canCancel"]'))
  assert.ok(research.includes('actionID.value'), 'a retry carries its action id')
  assert.ok(ios('NativeOutcomeCard.swift').includes('"/api/v1/agents/outcome-jobs/" + jobID + "/" + action'))
  assert.ok(ios('NativeWorkflowRunCard.swift').includes('"/retry"'))
})

test('every sentence the companion cards say is in the catalogue in every language', () => {
  const catalogue = JSON.parse(ios('NativeChat.xcstrings')) as {
    strings: Record<string, { localizations: Record<string, { stringUnit?: { state: string; value: string } }> }>
  }
  const used = new Set<string>()
  for (const file of FILES) {
    for (const match of ios(file).matchAll(/\bL\(\s*"((?:[^"\\]|\\.)*)"/g)) used.add(match[1].replace(/\\"/g, '"'))
  }
  assert.ok(used.size > 60, 'the cards say something')
  for (const key of used) {
    const entry = catalogue.strings[key]
    assert.ok(entry, `missing from NativeChat.xcstrings: ${key}`)
    for (const language of LANGUAGES) {
      const unit = entry.localizations[language]?.stringUnit
      assert.equal(unit?.state, 'translated', `${language}: ${key}`)
      assert.ok(unit?.value.trim(), `${language}: ${key}`)
      // A translation keeps the same placeholders as the sentence it translates.
      const placeholders = (text: string) => (text.match(/%(?:\d\$)?(?:@|lld)/g) ?? []).sort().join(',')
      assert.equal(placeholders(unit!.value), placeholders(key), `${language} placeholders: ${key}`)
    }
  }
})

test('the other languages are translated, not copied from English', () => {
  const catalogue = JSON.parse(ios('NativeChat.xcstrings')) as {
    strings: Record<string, { localizations: Record<string, { stringUnit?: { value: string } }> }>
  }
  // Words that are the same in every language the app ships (a service name, a file type) are exempt.
  const alike = new Set(['Open on research.deepwater.live', 'Connect Slack', 'Download sources (.csv)',
    'Download summary (.md)', 'Download report (.md)', '%@ / %@ · revision %@'])
  const copied: string[] = []
  for (const file of FILES) {
    for (const match of ios(file).matchAll(/\bL\(\s*"((?:[^"\\]|\\.)*)"/g)) {
      const key = match[1].replace(/\\"/g, '"')
      if (alike.has(key)) continue
      const entry = catalogue.strings[key]
      for (const language of ['cs', 'de', 'es', 'fr', 'it']) {
        if (entry.localizations[language]?.stringUnit?.value === key) copied.push(`${language}: ${key}`)
      }
    }
  }
  assert.deepEqual(copied, [])
})
