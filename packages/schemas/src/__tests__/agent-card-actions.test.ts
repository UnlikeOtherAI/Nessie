import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AgentCardSpecSchema } from '../agent-card.js'
import { baseSpec } from './agent-card-fixture.js'

test('action keys must be unique', () => {
  const result = AgentCardSpecSchema.safeParse({
    ...baseSpec,
    actions: [
      { key: 'ok', label: 'OK', style: 'primary', submits: true },
      { key: 'ok', label: 'Fine', style: 'secondary', submits: true },
    ],
  })
  assert.equal(result.success, false)
})

test('a card with inputs needs a submitting action', () => {
  const result = AgentCardSpecSchema.safeParse({
    ...baseSpec,
    actions: [{ key: 'cancel', label: 'Cancel', style: 'secondary', submits: false }],
    blocks: [{ input: 'text', key: 'note', label: 'Note', type: 'input' }],
  })
  assert.equal(result.success, false)
  assert.match(result.error?.issues[0]?.message ?? '', /submits/)
})

test('same-app doorways distinguish navigation from submitting or preserving a draft', () => {
  assert.equal(
    AgentCardSpecSchema.safeParse({
      ...baseSpec,
      actions: [
        { key: 'send', label: 'Send', style: 'primary', submits: true },
        { collectsValues: true, href: '/mail/mailbox/account/compose', key: 'edit', label: 'Edit', style: 'secondary', submits: false },
      ],
    }).success,
    true,
  )
  assert.equal(
    AgentCardSpecSchema.safeParse({
      ...baseSpec,
      actions: [{ href: 'https://example.test', key: 'edit', label: 'Edit', style: 'secondary', submits: true }],
    }).success,
    false,
  )
  assert.equal(
    AgentCardSpecSchema.safeParse({
      ...baseSpec,
      actions: [{ href: '/\\evil.test', key: 'edit', label: 'Edit', style: 'secondary', submits: true }],
    }).success,
    false,
  )
  assert.equal(
    AgentCardSpecSchema.safeParse({
      ...baseSpec,
      actions: [{ href: '/mail', key: 'review', label: 'Review', style: 'primary', submits: false }],
    }).success,
    true,
  )
  assert.equal(
    AgentCardSpecSchema.safeParse({
      ...baseSpec,
      actions: [{ href: 'mail', key: 'edit', label: 'Edit', style: 'secondary', submits: true }],
    }).success,
    false,
  )
  assert.equal(
    AgentCardSpecSchema.safeParse({
      ...baseSpec,
      actions: [{ href: '/mail%2fescape', key: 'edit', label: 'Edit', style: 'secondary', submits: true }],
    }).success,
    false,
  )
  assert.equal(
    AgentCardSpecSchema.safeParse({
      ...baseSpec,
      actions: [{ href: '/mail\nunsafe', key: 'edit', label: 'Edit', style: 'secondary', submits: true }],
    }).success,
    false,
  )
  assert.equal(
    AgentCardSpecSchema.safeParse({
      ...baseSpec,
      actions: [{ collectsValues: true, key: 'edit', label: 'Edit', style: 'secondary', submits: false }],
    }).success,
    false,
  )
  assert.equal(
    AgentCardSpecSchema.safeParse({
      ...baseSpec,
      blocks: [{ key: 'token', label: 'Token', type: 'secret', destination: { kind: 'vault_secret', name: 'TEST_TOKEN', scopeType: 'personal' } }],
      actions: [{ collectsValues: true, href: '/mail', key: 'edit', label: 'Edit', style: 'secondary', submits: false }],
    }).success,
    false,
  )
})
