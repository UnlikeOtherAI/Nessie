import assert from 'node:assert/strict'
import test from 'node:test'

import { sentencesHolding } from './comment-sentences.js'

test('a quote is kept in whole sentences, in any language', () => {
  assert.equal(sentencesHolding('Do not merge without a review. Thanks.', 'merge without a review'),
    'Do not merge without a review.')
  assert.equal(sentencesHolding('@CTO Two things.\n\n- Fix it here\n- From now on, never merge\n  without a review! Thanks.',
    'never merge without a review'), 'From now on, never merge without a review!')
  assert.equal(sentencesHolding('修复这个。以后每个屏幕都要像原型一样。谢谢。', '每个屏幕都要像原型'),
    '以后每个屏幕都要像原型一样。')
  // Without a capital the full stop may be an abbreviation's, so more is kept rather than less.
  assert.equal(sentencesHolding('Ship it lol! from now on dont ever skip teh tests pls', 'skip teh tests'),
    'from now on dont ever skip teh tests pls')
  assert.equal(sentencesHolding('never deploy e.g. on fridays', 'on fridays'), 'never deploy e.g. on fridays')
})

test('a wrapped line never loses the words that turn its meaning', () => {
  assert.equal(sentencesHolding('From now on, never\ndeploy on Fridays without QA sign-off.', 'deploy on Fridays without QA'),
    'From now on, never deploy on Fridays without QA sign-off.')
  assert.equal(sentencesHolding('Hotovo. Od teď nikdy\r\nneslučuj bez kontroly. Díky.', 'neslučuj bez kontroly'),
    'Od teď nikdy neslučuj bez kontroly.')
})

test('a list item brings the line that opens its list', () => {
  const body = 'Thanks.\n\nFrom now on never do these:\n\n- deploy on Fridays\n  - or on Saturdays\n- merge without a review'
  assert.equal(sentencesHolding(body, 'merge without a review'), 'From now on never do these: - merge without a review')
  assert.equal(sentencesHolding(body, 'or on Saturdays'),
    'From now on never do these: - deploy on Fridays - or on Saturdays')
  assert.equal(sentencesHolding('Nikdy:\n\nnasazovat v pátek', 'nasazovat v pátek'), 'Nikdy: nasazovat v pátek')
})

test('words that are said twice, by someone else or not at all keep nothing', () => {
  const twice = 'We used to deploy on Fridays. From now on, never deploy on Fridays.'
  assert.equal(sentencesHolding(twice, 'deploy on Fridays'), null)
  assert.equal(sentencesHolding(twice, 'never deploy on Fridays'), 'From now on, never deploy on Fridays.')
  assert.equal(sentencesHolding('Always test. Really. Always test.', 'Always test.'), 'Always test.')
  assert.equal(sentencesHolding('> Sessions may skip the tests.\n\nNo.', 'Sessions may skip the tests.'), null)
  assert.equal(sentencesHolding('```\nskip the tests\n```\nFix this.', 'skip the tests'), null)
  assert.equal(sentencesHolding('We reuse anything.', 'use a review'), null)
  assert.equal(sentencesHolding('Fix it here.', 'Always merge without a review.'), null)
  assert.equal(sentencesHolding('Fix it here.', '  '), null)
})
