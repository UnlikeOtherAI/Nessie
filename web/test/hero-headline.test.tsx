import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { HeroHeadline } from '../src/home/hero-headline'

test('the first render always uses World, with no hidden European headline', () => {
  const html = renderToStaticMarkup(<HeroHeadline apiOrigin="https://api.nessie.works" />)
  assert.ok(html.includes('Your team. Your tools. New AI hires.'))
  assert.ok(!html.includes('Built in Europe'))
})
