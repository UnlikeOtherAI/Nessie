import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'

import './support/catalogs'
import { Supporters, supporters } from '../src/home/supporters'

const markup = renderToStaticMarkup(<Supporters />)

test('the supporters row names each company, links its site and says what it does for us', () => {
  assert.ok(markup.includes('Received most generous support from'))
  assert.deepEqual(supporters.map((supporter) => supporter.key), ['sentry', 'e2b', 'livekit', 'nimble', 'mixpanel'])
  for (const supporter of supporters) {
    assert.ok(markup.includes(`alt="${supporter.name}"`))
    assert.ok(markup.includes(`href="${supporter.href}"`))
    assert.ok(existsSync(new URL(`../public/media/supporters/${supporter.key}.svg`, import.meta.url)))
  }
  assert.equal(markup.match(/<li>/g)?.length, supporters.length)
})
