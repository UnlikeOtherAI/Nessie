import assert from 'node:assert/strict'
import test from 'node:test'

import { passageHolding } from './comment-passage.js'

test('a short comment is kept as it stands, whatever part of it is quoted', () => {
  for (const [body, quote, kept] of [
    ['From now on, never\ndeploy on Fridays.', 'deploy on Fridays', 'From now on, never deploy on Fridays.'],
    ['Nikdy:\r\n\r\n- nasazovat v pátek\r\n- slučovat bez kontroly', 'slučovat bez kontroly',
      'Nikdy: - nasazovat v pátek - slučovat bez kontroly'],
    ['Ab sofort niemals am 1. Mai deployen.', 'Mai deployen.', 'Ab sofort niemals am 1. Mai deployen.'],
    ['修复这个。以后每个屏幕都要像原型一样。', '每个屏幕都要像原型', '修复这个。以后每个屏幕都要像原型一样。'],
    ['ship it lol. from now on dont ever skip teh tests pls 🙏', 'skip teh tests',
      'ship it lol. from now on dont ever skip teh tests pls 🙏'],
  ] as const) assert.equal(passageHolding(body, quote, 500), kept)
})

test('of a long comment the paragraph is kept, with all that leads into it and goes on with it', () => {
  const kept = (body: string, quote: string) => passageHolding(body, quote, 10)
  const before = 'Fix the list first.\n\n'
  assert.equal(kept(`${before}Thanks. From now on, never\n  merge without a review! Bye.\n\nSee you.`, 'merge without a review'),
    'Thanks. From now on, never merge without a review! Bye.')
  assert.equal(kept(`${before}Never do these:\n\n- Deploy on Fridays.\n\n\n- Skip tests.`, 'Skip tests.'),
    'Never do these: - Deploy on Fridays. - Skip tests.')
  assert.equal(kept(`${before}- Never deploy on Fridays.\n\n  Or on Saturdays.`, 'Or on Saturdays.'),
    'Fix the list first. - Never deploy on Fridays. Or on Saturdays.')
  assert.equal(kept(`${before}## Never do this\r\n\r\nDeploy on Fridays.`, 'Deploy on Fridays.'),
    '## Never do this Deploy on Fridays.')
  assert.equal(kept(`${before}Od teď platí maketa.\n\nA také písma.\n\nDíky.`, 'platí maketa.\n\nA také'),
    'Od teď platí maketa. A také písma.')
  for (const [body, quote, rule] of [
    ['## Deploy on Fridays\n\nNever do this.\n\nBye.', 'Deploy on Fridays', '## Deploy on Fridays Never do this.'],
    ['From now on, deploy automatically\n\nonly to staging, never to production.\n\nBye.', 'deploy automatically',
      'From now on, deploy automatically only to staging, never to production.'],
    ['From now on, skip integration tests.\n\n  Never on release branches.\n\nBye.', 'skip integration tests',
      'From now on, skip integration tests. Never on release branches.'],
    ['Never do these:\n\n- Deploy on Fridays.\n\n- Skip tests.\n\nBye.', 'Deploy on Fridays',
      'Never do these: - Deploy on Fridays. - Skip tests.'],
  ] as const) assert.equal(kept(before + body, quote), rule)
})

test('words that are said twice, may be someone else\'s or are not there keep nothing', () => {
  const twice = 'We used to deploy on Fridays.\n\nNever deploy on Fridays.'
  assert.equal(passageHolding(twice, 'deploy on Fridays', 10), null)
  assert.equal(passageHolding(twice, 'Never deploy on Fridays', 10), 'Never deploy on Fridays.')
  assert.equal(passageHolding(`We deploy on Fridays in QA and ${twice}`, 'deploy on Fridays', 10), null)
  assert.equal(passageHolding('We skip tests. Never skip\n\ntests.', 'skip tests', 10), null)
  assert.equal(passageHolding('> Sessions may skip the tests.\n\nNo.', 'No.', 500), null)
  assert.equal(passageHolding('The log says ```skip the tests```, wrong.', 'skip the tests', 500), null)
  assert.equal(passageHolding('We reuse anything.', 'use a review', 500), null)
  assert.equal(passageHolding('Fix it here.', '  ', 500), null)
})
