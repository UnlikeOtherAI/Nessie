import assert from 'node:assert/strict'
import test from 'node:test'

import { sentencesHolding } from './ticket-rule.js'

test('a quote is kept in whole sentences, in any language and whatever its line breaks', () => {
  const body = '@CTO Two things.\n\n- Fix it here\n- From now on, never merge\n  without a review! Thanks.'
  assert.equal(sentencesHolding(body, 'never merge without a review'), '- From now on, never merge without a review!')
  assert.equal(sentencesHolding('Do not merge without a review. Thanks.', 'merge without a review'),
    'Do not merge without a review.')
  assert.equal(sentencesHolding('Dvě věci. Od teď musí každá obrazovka\nfungovat jako maketa. Díky.',
    'obrazovka fungovat'), 'Od teď musí každá obrazovka fungovat jako maketa.')
  assert.equal(sentencesHolding('修复这个。以后每个屏幕都要像原型一样。谢谢。', '每个屏幕都要像原型'),
    '以后每个屏幕都要像原型一样。')
})

test('words the comment does not hold keep nothing', () => {
  assert.equal(sentencesHolding('Fix it here.', 'Always merge without a review.'), null)
  assert.equal(sentencesHolding('Fix it here.', '  '), null)
})
