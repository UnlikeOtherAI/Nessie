import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import { toChannelNameInput } from '@nessie/schemas'
import {
  createChannelErrorMessage,
  isDuplicateChannelError,
  normalizeChannelNameForSubmit,
} from '../src/components/shared/create-channel-form'
import { catalogs } from './support/catalogs.js'

test('channel name normalization preserves mid-typing hyphens while trimming them on submit', () => {
  assert.equal(toChannelNameInput('design-'), 'design-')
  assert.equal(toChannelNameInput('design '), 'design-')
  assert.equal(toChannelNameInput('  QA_W4 Stress!!  '), 'qaw4-stress-')

  assert.equal(normalizeChannelNameForSubmit('  QA_W4 Stress!!  '), 'qaw4-stress')
  assert.equal(normalizeChannelNameForSubmit('qaw4-stress-'), 'qaw4-stress')
  assert.equal(normalizeChannelNameForSubmit('---design---reviews---'), 'design-reviews')
  assert.equal(normalizeChannelNameForSubmit('   ---   '), '')
})

test('duplicate channel 409 conflict surfaces the dedicated conflict copy instead of generic error', () => {
  const copy = {
    alreadyExists: 'A channel with that name already exists.',
    fallback: 'Unable to create channel.',
  }
  const conflictWithCode = new ApiClientError(
    'A standalone channel with slug "general" already exists',
    'CHANNEL_SLUG_CONFLICT',
    409,
  )
  const conflictByStatus = new ApiClientError('Conflict', undefined, 409)
  const serverFailure = new ApiClientError('Internal error', 'INTERNAL_ERROR', 500)

  assert.equal(isDuplicateChannelError(conflictWithCode), true)
  assert.equal(isDuplicateChannelError(conflictByStatus), true)
  assert.equal(isDuplicateChannelError(serverFailure), false)
  assert.equal(isDuplicateChannelError(new Error('network')), false)

  assert.equal(createChannelErrorMessage(conflictWithCode, copy), copy.alreadyExists)
  assert.equal(createChannelErrorMessage(conflictByStatus, copy), copy.alreadyExists)
  assert.equal(createChannelErrorMessage(serverFailure, copy), copy.fallback)
  assert.equal(createChannelErrorMessage(new Error('network'), copy), copy.fallback)
})

test('every supported locale translates createChannel.alreadyExists distinctly from createChannel.error', () => {
  for (const [locale, catalog] of Object.entries(catalogs)) {
    const alreadyExists = catalog.channels.createChannel.alreadyExists
    const fallback = catalog.channels.createChannel.error
    assert.equal(typeof alreadyExists, 'string', `${locale} defines createChannel.alreadyExists`)
    assert.ok(alreadyExists.trim().length > 0, `${locale} createChannel.alreadyExists is non-empty`)
    assert.notEqual(alreadyExists, fallback, `${locale} conflict message is distinct from generic fallback`)
  }
})

test('CreateChannelDialog trims name on submit and routes 409 conflicts through createChannelErrorMessage', () => {
  const source = readFileSync(
    new URL('../src/components/shared/CreateChannelDialog.tsx', import.meta.url),
    'utf8',
  )
  assert.match(source, /const label = normalizeChannelNameForSubmit\(name\)/)
  assert.match(source, /setName\(label\)/)
  assert.match(source, /createChannelErrorMessage\(error,\s*\{/)
  assert.match(source, /t\('createChannel\.alreadyExists'\)/)
})
