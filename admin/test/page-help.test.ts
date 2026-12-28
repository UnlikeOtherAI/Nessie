import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { MODEL_RESIDENCY_SURCHARGE_PERCENT } from '@nessie/schemas'
import { PAGE_HELP, isPageHelpTopic, type PageHelpTopic } from '../src/facades/page-help/content'
import type { PageHelp } from '../src/facades/page-help/model'
import { pageHelpAt, topicHelp } from '../src/facades/page-help/pages'
import { catalogText } from '../src/facades/page-help/words'
import { LANGUAGES } from '../src/i18n/languages'

const files = new Map<string, unknown>()
const wordsOf = (language: string) => catalogText(namespace => {
  const path = `../src/i18n/locales/${language}/${namespace}.json`
  if (!files.has(path)) files.set(path, JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')))
  return files.get(path)
})
const english = wordsOf('en-GB')
const topics = Object.keys(PAGE_HELP).filter(isPageHelpTopic)
const id = '6f1c2f0a-7a5b-4c7e-9d3e-1b2a3c4d5e6f'

const sentences = ({ passages }: PageHelp): string[] => passages.flatMap((
  { after, points, steps, terms, text, title },
) => [
  title, ...text ?? [], ...points?.map(point => point.text) ?? [], ...steps ?? [], ...after ?? [],
  ...terms?.flatMap(({ meaning, term }) => [term, meaning]) ?? [],
])

test('every topic is written in every language, with every value filled in', () => {
  for (const { code } of LANGUAGES) {
    for (const topic of topics) {
      const help = topicHelp(topic, wordsOf(code))
      assert.ok(help.passages.length, `${topic} ${code}`)
      for (const sentence of sentences(help)) {
        assert.ok(sentence.trim(), `${topic} ${code}`)
        // Outreach shows a field the way a person writes it.
        assert.doesNotMatch(sentence.replace('{{first_name}}', ''), /\{\{/, `${topic} ${code}: ${sentence}`)
      }
    }
  }
})

test('the price of a region is the one the models are sold at', () => {
  const percent = String(MODEL_RESIDENCY_SURCHARGE_PERCENT.us)
  for (const topic of ['models', 'modelPlan'] as const) {
    assert.ok(sentences(topicHelp(topic, english)).some(sentence => sentence.includes(percent)), topic)
  }
})

test('an address has the help its web page shows', () => {
  const pages: [address: string, topic: PageHelpTopic | null, managesTeam?: boolean][] = [
    ['/calendar', 'calendar'], ['/calendar/events/e1', 'calendar'], ['/comms/dashboard', 'clients'], ['/comms/outreach', 'outreach'],
    ['/comms/newsletter', 'newsletters'], ['/comms/newsletter?tab=forms', 'signupForms'],
    [`/comms/newsletter/campaigns/${id}`, null], [`/comms/newsletter/campaigns/${id}/content`, 'newsletterBuilder'],
    ['/channels', null], ['/channels/inbox/all', 'mail'], [`/channels/inbox/mail/mailbox/${id}/threads/a%2Fb`, 'mail'],
    ['/knowledge-base/tables', 'tables'], ['/dev/deeptest?tab=access', 'deepTest'], ['/dev/deeptest/agreement', null],
    [`/projects/security/${id}`, 'securityProject'], [`/projects/security/${id}/findings/${id}`, 'securityFinding'],
    [`/projects/${id}/architecture`, 'architectureReview'], [`/projects/${id}/architecture/findings/${id}`, 'architectureReview'],
    [`/admin/agents/${id}?tab=skills`, 'agent'], ['/admin/agents/new', null], ['/admin/agents', null],
    ['/admin/computers', 'computers'], ['/settings/computers', 'computers'], ['/admin/models', 'models'],
    ['/admin/models?tab=audio', null], ['/admin/phone-numbers/new', 'numbers'],
    [`/admin/phone-numbers/applications/${id}`, 'numberApplication'],
    [`/admin/teams/${id}/phone-numbers/${id}`, 'teamNumber'],
    ['/admin/email-addresses', 'emailAddresses', true], ['/admin/email-addresses', 'personalEmail', false],
    ['/admin/advanced/models', 'modelPlan'], ['/admin/advanced/agent-templates/writer', 'templates'],
    ['/admin/people', null],
  ]
  for (const [address, topic, managesTeam = false] of pages) {
    assert.deepEqual(pageHelpAt(address, { managesTeam }, english), topic && topicHelp(topic, english), address)
  }
})

test('Finance has the help of the page that is open', () => {
  const at = (address: string) => pageHelpAt(address, { managesTeam: true }, english)
  const accounts = at('/finance/live/cash/accounts')
  assert.ok(accounts?.passages[0]?.text?.[0])
  assert.ok(accounts.passages.slice(1).every(({ terms }) => terms?.length))
  assert.notDeepEqual(at('/finance/live/invoices'), accounts)
  assert.ok(at('/admin/finance?section=issuer'))
  for (const address of ['/finance/live/me', `/finance/live/me/payslips/${id}`, '/finance/live/cash/receipts?tab=review']) {
    assert.ok(at(address)?.passages[0]?.text?.[0], address)
  }
})

test('words that are missing are an error and never a key on the screen', () => {
  assert.throws(() => english('sms:help.nothing'))
  assert.equal(isPageHelpTopic('toString'), false)
})
