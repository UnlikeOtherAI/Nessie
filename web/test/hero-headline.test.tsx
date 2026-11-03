import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { HeroHeadline } from '../src/home/hero-headline'
import { englishCopy } from './support/catalogs'

test('the first render always uses World, with no hidden European headline', () => {
  const html = renderToStaticMarkup(<HeroHeadline apiOrigin="https://api.nessie.works" />)
  const hero = englishCopy('hero')
  assert.ok(html.includes(hero.title))
  assert.ok(!html.includes(hero.euTitle))
})
