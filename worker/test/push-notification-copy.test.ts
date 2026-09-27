import assert from 'node:assert/strict'
import test from 'node:test'
import { UiLanguageSchema } from '@nessie/schemas'
import {
  formatBudgetSpend,
  formatPushCopy,
  pushCopyKeys,
} from '../src/control/push-notification-copy.js'

const placeholders = (copy: string): string[] =>
  [...copy.matchAll(/\{\{([a-zA-Z]+)\}\}/gu)].map((match) => match[1]).sort()

test('every push notice has nonempty copy and matching placeholders in every language', () => {
  assert.ok(pushCopyKeys.length > 25)
  for (const key of pushCopyKeys) {
    const expected = placeholders(formatPushCopy('en-GB', key))
    for (const locale of UiLanguageSchema.options) {
      const copy = formatPushCopy(locale, key)
      assert.ok(copy.trim(), `${locale}/${key} is empty`)
      assert.deepEqual(placeholders(copy), expected, `${locale}/${key} placeholders differ`)
    }
  }
})

test('budget amounts use the recipient language for the amount relationship', () => {
  const cost = { spentUsd: 12, costLimitUsd: 20, spentTokens: 0, tokenLimit: null }
  const tokens = { spentUsd: null, costLimitUsd: null, spentTokens: 12, tokenLimit: 20 }
  assert.match(formatBudgetSpend('en-GB', cost), / of /u)
  assert.match(formatBudgetSpend('cs', cost), / z /u)
  assert.match(formatBudgetSpend('de', tokens), / von /u)
  assert.doesNotMatch(formatBudgetSpend('fr', tokens), / of /u)
})
