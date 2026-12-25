import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { JSDOM } from 'jsdom'

import { EmailComposer } from '../src/components/shared/email-composer/EmailComposer.js'
import { renderLoadedMarkup } from './support/render-loaded-markup.js'

/*
 * The one email surface (docs/standards/email-composer.md): the letter's head
 * as fields or as text, a body that is the rich editor, a plain text field or
 * the words as they leave, and the signature under the body.
 */

const render = async (props: Parameters<typeof EmailComposer>[0]) =>
  new JSDOM(`<body>${await renderLoadedMarkup(createElement(EmailComposer, props))}</body>`).window.document

test('a field with onChange is an input under its label; one without is its text', async () => {
  const doc = await render({
    body: { label: 'Message', value: 'Hi', onChange: () => undefined },
    fields: [
      { key: 'from', label: 'From', value: 'sales@rush.example' },
      { key: 'to', label: 'To', value: 'ann@pub.example', onChange: () => undefined, required: true,
        error: 'Enter an address', inputType: 'email' },
      { key: 'subject', label: 'Subject', value: 'A guest ale', onChange: () => undefined },
    ],
  })
  const inputs = [...doc.querySelectorAll('input')]
  assert.deepEqual(inputs.map((input) => input.value), ['ann@pub.example', 'A guest ale'])
  assert.equal(inputs[0]?.type, 'email')
  assert.equal(inputs[0]?.getAttribute('aria-invalid'), 'true')
  assert.equal(doc.querySelector(`label[for="${inputs[0]?.id}"]`)?.textContent, 'To *')
  assert.equal(inputs[0]?.getAttribute('aria-required'), 'true')
  assert.equal(inputs[0]?.required, false, 'each form validates when it is sent')
  assert.match(doc.body.textContent ?? '', /Enter an address/)
  assert.equal(doc.querySelector('.email-composer-value')?.textContent, 'sales@rush.example')
  assert.ok(doc.querySelector('.email-composer-subject input'), 'the subject row is marked as the subject')
})

test('an editable body is the rich editor unless the mailbox sends plain text', async () => {
  const rich = await render({ body: { label: 'Message', value: 'Hi', onChange: () => undefined }, fields: [] })
  assert.ok(rich.querySelector('.admin-markdown-editor'))
  assert.equal(rich.querySelector('textarea'), null)
  const plain = await render({ body: { format: 'plain', label: 'Message', value: '**Hi**', onChange: () => undefined },
    fields: [] })
  assert.equal(plain.querySelector('.admin-markdown-editor'), null)
  assert.equal(plain.querySelector('textarea.email-composer-plain')?.textContent, '**Hi**')
})

test('a body without onChange reads as the email, formatting drawn, never a field', async () => {
  const doc = await render({ body: { label: 'Message', value: 'Dobrý den,\n\n**sklad** a marže' }, fields: [] })
  assert.equal(doc.querySelector('textarea, input, .admin-markdown-editor'), null)
  assert.equal(doc.querySelector('[role="document"] strong')?.textContent, 'sklad')
  assert.equal(doc.querySelector('.email-composer')?.getAttribute('data-settled'), 'true')
})

test('the signature sits under the body and the files under the signature, in the same frame', async () => {
  const doc = await render({
    attachments: createElement('span', { id: 'files' }, 'menu.pdf'),
    body: { label: 'Message', value: 'Hi' },
    fields: [],
    signature: createElement('span', { id: 'signature' }, 'Joska'),
  })
  const frame = doc.querySelector('.email-composer')
  const order = [...(frame?.children ?? [])].map((child) => child.className)
  assert.deepEqual(order, ['email-composer-body', 'email-composer-signature', 'email-composer-attachments'])
  assert.ok(doc.querySelector('.email-composer-signature #signature'))
})
