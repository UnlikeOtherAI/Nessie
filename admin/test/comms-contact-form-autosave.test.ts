import assert from 'node:assert/strict'
import test from 'node:test'

import { createPublicFormAutosave } from '../src/components/features/comms/public-forms/public-form-autosave'

type Field = { kind: string; label: string; required: boolean; tag: string }
type Form = { fields: Field[]; title?: string }
type Patch = { fields?: Field[]; title?: string }

type Deferred<T> = {
  promise: Promise<T>
  reject: (error: unknown) => void
  resolve: (value: T) => void
}

const defer = <T,>(): Deferred<T> => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, reject, resolve }
}

const flushMicrotasks = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

test('rapid toggle + add-field merges against latest local fields and never drops the first edit', async () => {
  const initial: Field[] = [
    { kind: 'email', label: 'Email', required: true, tag: 'email' },
    { kind: 'phone', label: 'Phone', required: false, tag: 'phone' },
  ]
  const sent: Array<{ hasFollowUpOnResolve: boolean | null; patch: Patch; deferred: Deferred<Form> }> = []
  let renderedFields: Field[] = initial

  const autosave = createPublicFormAutosave<Form, Field, Patch>({
    initialFields: initial,
    onFieldsChange: (next) => { renderedFields = next },
    send: async (patch, hasQueuedFollowUp) => {
      const deferred = defer<Form>()
      const entry = { deferred, hasFollowUpOnResolve: null as boolean | null, patch }
      sent.push(entry)
      const saved = await deferred.promise
      entry.hasFollowUpOnResolve = hasQueuedFollowUp()
      return saved
    },
  })

  // 1. User toggles "Phone is required" -> starts PATCH 1 immediately.
  const firstSave = autosave.mutateFields((current) =>
    current.map((field) => (field.tag === 'phone' ? { ...field, required: true } : field)))
  assert.ok(firstSave)
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.patch.fields?.[1]?.required, true)
  assert.equal(renderedFields[1]?.required, true)

  // 2. 200ms later (while PATCH 1 is still in flight), user clicks "Add a field -> Text".
  const secondSave = autosave.mutateFields((current) => [
    ...current,
    { kind: 'text', label: 'Text', required: false, tag: 'text' },
  ])
  assert.ok(secondSave)
  // Serialized: PATCH 2 waits behind PATCH 1, but local state already shows BOTH edits.
  assert.equal(sent.length, 1)
  assert.deepEqual(
    renderedFields.map((field) => [field.tag, field.required]),
    [['email', true], ['phone', true], ['text', false]],
  )

  // 3. PATCH 1 finishes with the intermediate snapshot (no Text field yet).
  sent[0]!.deferred.resolve({ fields: sent[0]!.patch.fields! })
  await firstSave
  await flushMicrotasks()

  // PATCH 1 saw a queued follow-up so cache sync will NOT clobber local edits,
  // and local state still holds the added Text field.
  assert.equal(sent[0]!.hasFollowUpOnResolve, true)
  assert.deepEqual(
    autosave.readFields().map((field) => [field.tag, field.required]),
    [['email', true], ['phone', true], ['text', false]],
  )

  // 4. PATCH 2 is dispatched carrying BOTH Phone(required: true) AND Text.
  assert.equal(sent.length, 2)
  assert.deepEqual(
    sent[1]!.patch.fields?.map((field) => [field.tag, field.required]),
    [['email', true], ['phone', true], ['text', false]],
  )

  sent[1]!.deferred.resolve({ fields: sent[1]!.patch.fields! })
  await secondSave
  assert.equal(sent[1]!.hasFollowUpOnResolve, false)
  assert.deepEqual(
    renderedFields.map((field) => [field.tag, field.required]),
    [['email', true], ['phone', true], ['text', false]],
  )
})

test('multiple queued field and non-field edits coalesce into one follow-up PATCH', async () => {
  const initial: Field[] = [
    { kind: 'email', label: 'Email', required: true, tag: 'email' },
    { kind: 'phone', label: 'Phone', required: false, tag: 'phone' },
  ]
  const sent: Array<{ patch: Patch; deferred: Deferred<Form> }> = []

  const autosave = createPublicFormAutosave<Form, Field, Patch>({
    initialFields: initial,
    onFieldsChange: () => undefined,
    send: (patch) => {
      const deferred = defer<Form>()
      sent.push({ deferred, patch })
      return deferred.promise
    },
  })

  const p1 = autosave.mutateFields((current) =>
    current.map((field) => (field.tag === 'phone' ? { ...field, required: true } : field)))
  const p2 = autosave.mutateFields((current) => [
    ...current,
    { kind: 'text', label: 'Notes', required: false, tag: 'text' },
  ])
  const p3 = autosave.mutateFields((current) =>
    current.map((field) => (field.tag === 'text' ? { ...field, required: true } : field)))
  const p4 = autosave.enqueue({ title: 'Contact us' })

  assert.equal(sent.length, 1)
  sent[0]!.deferred.resolve({ fields: sent[0]!.patch.fields! })
  await p1
  await flushMicrotasks()

  assert.equal(sent.length, 2)
  assert.equal(sent[1]!.patch.title, 'Contact us')
  assert.deepEqual(
    sent[1]!.patch.fields?.map((field) => [field.tag, field.required]),
    [['email', true], ['phone', true], ['text', true]],
  )

  sent[1]!.deferred.resolve({ fields: sent[1]!.patch.fields!, title: 'Contact us' })
  await Promise.all([p2, p3, p4])
})

test('stale server refetch is ignored while writes are pending and applied once idle', async () => {
  const initial: Field[] = [
    { kind: 'email', label: 'Email', required: true, tag: 'email' },
    { kind: 'phone', label: 'Phone', required: false, tag: 'phone' },
  ]
  const deferred = defer<Form>()
  let renderedFields: Field[] = initial

  const autosave = createPublicFormAutosave<Form, Field, Patch>({
    initialFields: initial,
    onFieldsChange: (next) => { renderedFields = next },
    send: () => deferred.promise,
  })

  const save = autosave.mutateFields((current) =>
    current.map((field) => (field.tag === 'phone' ? { ...field, required: true } : field)))

  // Background GET arrives with stale Phone(required: false): must NOT overwrite local edits.
  autosave.syncFromServer(initial)
  assert.equal(renderedFields[1]?.required, true)
  assert.equal(autosave.readFields()[1]?.required, true)

  const confirmed = [{ kind: 'email', label: 'Email', required: true, tag: 'email' },
    { kind: 'phone', label: 'Phone', required: true, tag: 'phone' }]
  deferred.resolve({ fields: confirmed })
  await save

  // Once idle, a fresh server sync is accepted.
  const external = [...confirmed, { kind: 'text', label: 'Company', required: false, tag: 'company' }]
  autosave.syncFromServer(external)
  assert.deepEqual(autosave.readFields(), external)
})

test(
  'failed follow-up PATCH rolls back to last server-confirmed fields without losing earlier confirmed edit',
  async () => {
  const initial: Field[] = [
    { kind: 'email', label: 'Email', required: true, tag: 'email' },
    { kind: 'phone', label: 'Phone', required: false, tag: 'phone' },
  ]
  const sent: Array<{ patch: Patch; deferred: Deferred<Form> }> = []
  let renderedFields: Field[] = initial
  let reportedError: unknown = null

  const autosave = createPublicFormAutosave<Form, Field, Patch>({
    initialFields: initial,
    onFieldsChange: (next) => { renderedFields = next },
    onFieldsError: (error) => { reportedError = error },
    send: (patch) => {
      const deferred = defer<Form>()
      sent.push({ deferred, patch })
      return deferred.promise
    },
  })

  const p1 = autosave.mutateFields((current) =>
    current.map((field) => (field.tag === 'phone' ? { ...field, required: true } : field)))
  const p2 = autosave.mutateFields((current) => [
    ...current,
    { kind: 'text', label: 'Extra', required: false, tag: 'text' },
  ])

  sent[0]!.deferred.resolve({ fields: sent[0]!.patch.fields! })
  await p1
  await flushMicrotasks()

  const refusal = new Error('Validation failed')
  sent[1]!.deferred.reject(refusal)
  await assert.rejects(p2!, /Validation failed/)

  assert.equal(reportedError, refusal)
  // Rolled back to PATCH 1's confirmed fields (Phone stays required: true, Extra is removed).
  assert.deepEqual(
    renderedFields.map((field) => [field.tag, field.required]),
    [['email', true], ['phone', true]],
  )
})
