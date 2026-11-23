import assert from 'node:assert/strict'
import test from 'node:test'

import { loadNewsletterDesign } from '@nessie/newsletter-designs'
import {
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_DEFAULT_STYLE,
  NEWSLETTER_EMPTY_BRAND,
  NewsletterDesignerOperationSchema,
  applyNewsletterDesignerOperation,
  runNewsletterDesignerCall,
  type NewsletterDesignerState,
} from '@nessie/schemas'

import { NEWSLETTER_DESIGNER_DESIGN_TOOLS, runNewsletterDesignerDesignCall } from '../src/services/newsletter-designer-designs.js'

// The design store beside the canvas (docs/standards/newsletter.md → "The
// newsletter designer"): a design is found in any words, made with the team's
// brand and handed to the canvas as operations the canvas makes with its own
// function; what cannot be made is said, for the model to correct.

const PICTURE = '22222222-2222-4222-8222-222222222222'
const state = (subject = ''): NewsletterDesignerState => ({
  document: { content: [], root: { props: { ...NEWSLETTER_DEFAULT_STYLE } } }, previewText: '', subject,
})
const brand = { ...NEWSLETTER_EMPTY_BRAND, industry: 'travel' as const, ownPictures: { 'hero-1': PICTURE } }

test('the two tools are declared lean', () => {
  assert.deepEqual(NEWSLETTER_DESIGNER_DESIGN_TOOLS.map((tool) => tool.function.name), ['email_list_designs', 'email_use_design'])
  assert.ok(JSON.stringify(NEWSLETTER_DESIGNER_DESIGN_TOOLS).length < 3_000)
})

test('designs are listed in any language and spelling', async () => {
  for (const query of ['invitation', 'pozvanka', 'Einladung', 'invitaton']) {
    const listed = await runNewsletterDesignerDesignCall('email_list_designs', { query, language: 'cs' }, state(), brand)
    assert.ok(listed?.ok && listed.note.includes('- event-invite (event): Pozvánka.'), `${query}: ${JSON.stringify(listed)}`)
    assert.ok(listed?.ok && listed.operations.length === 0, 'a list changes nothing')
  }
  assert.equal(await runNewsletterDesignerDesignCall('email_set', { blocks: [] }, state(), brand), null,
    'the designer\'s own tools are not theirs')
})

test('"the invitation in green" replaces the email on the canvas, fills an empty subject and keeps a written one', async () => {
  const used = await runNewsletterDesignerDesignCall('email_use_design',
    { designId: 'event-invite', palette: 'emerald', pictures: 'own', language: 'de' }, state(), brand)
  assert.ok(used?.ok, JSON.stringify(used))
  const design = await loadNewsletterDesign('event-invite')
  assert.deepEqual(used.operations.map((operation) => NewsletterDesignerOperationSchema.parse(operation).op), ['set', 'meta'])
  // The canvas makes the same operations with the function the server used, and arrives where the server did.
  const canvas = used.operations.reduce<NewsletterDesignerState>((current, operation) => {
    const applied = applyNewsletterDesignerOperation(current, operation)
    return applied.ok ? applied.state : assert.fail(applied.reason)
  }, state())
  assert.deepEqual(canvas, used.state)
  assert.equal(canvas.document.root.props.accentColor, '#0f5c45')
  assert.equal(canvas.subject, design?.copy.de.subject)
  assert.ok(JSON.stringify(canvas.document).includes(PICTURE), 'the team\'s own picture')
  assert.match(used.note, /^The email is now event-invite in emerald, font pair 0, own pictures\. Its blocks: /)

  const kept = await runNewsletterDesignerDesignCall('email_use_design', { designId: 'plain-note' }, state('Ours'), brand)
  assert.ok(kept?.ok)
  assert.equal(kept.state.subject, 'Ours')
  assert.ok(!kept.operations.some((operation) => operation.op === 'meta' && 'subject' in operation))
})

test('a design, a scheme or pictures that are not there are refused with why', async () => {
  for (const [args, says] of [
    [{ designId: 'nope' }, 'there is no design "nope"'],
    [{ designId: 'event-invite', palette: 'green' }, 'is not one of event-invite\'s colour schemes'],
    [{ designId: 'event-invite', fonts: 9 }, 'font pairs 0 to'],
    [{ designId: 'event-invite', pictures: 'own' }, 'no pictures of its own'],
  ] as const) {
    const refused = await runNewsletterDesignerDesignCall('email_use_design', args, state(), NEWSLETTER_EMPTY_BRAND)
    assert.ok(refused && !refused.ok && refused.reason.includes(says), JSON.stringify(refused))
  }
})

// A fault of the contract, reported rather than redesigned here: the block reference says "Any setting may be left
// out and takes its default", but a bare Social, Menu, Steps, Table, Gallery, Faq, Pricing or Products block — and
// some others — is refused for a missing setting. Either the reference or the defaults should change.
test('every kind can be written with every setting left out, as the block reference says', {
  todo: 'the contract owner decides whether the reference or the defaults change',
}, () => {
  const made = runNewsletterDesignerCall('email_set', { blocks: NEWSLETTER_BLOCK_TYPES.map((type) => ({ type })) },
    state(), { pictureIds: new Set() })
  assert.ok(made.ok, made.ok ? '' : made.reason)
})
