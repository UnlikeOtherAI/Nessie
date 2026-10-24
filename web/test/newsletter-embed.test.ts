import assert from 'node:assert/strict'
import test from 'node:test'
import { splitEmbed } from '../src/home/newsletter-signup'
import { code } from './support/newsletter'

test('the embed code splits into its markup and its two scripts, in order', () => {
  const { html, scripts } = splitEmbed(code)
  assert.ok(!html.includes('<script'))
  assert.ok(html.includes('<form action="https://api.nessie.works/api/newsletter/subscribe/post?f='))
  assert.ok(html.includes('id="nessie_embed_signup"'))
  assert.equal(scripts.length, 2)
  assert.equal(scripts[0]?.src, 'https://api.nessie.works/api/newsletter/embed.js')
  assert.equal(scripts[1]?.src, null)
  assert.match(scripts[1]?.text ?? '', /window\.nessieSignup=window\.nessieSignup\|\|\[\]\)\.push\(/)
})
