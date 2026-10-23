import assert from 'node:assert/strict'
import test from 'node:test'
import { formatSuperAdminReference, resolveSuperAdminSelector, setSuperAdmin } from './super-admin.js'

const account = { id: 'stable-local-id', uoaSub: null, email: 'local@example.com', displayName: 'Local person' }
test('local super-admin output retains local names and handles erased profile fields', () => {
  assert.equal(formatSuperAdminReference(account), 'local@example.com (Local person)')
  assert.equal(formatSuperAdminReference({ ...account, email: null, displayName: null }), 'user:stable-local-id')
})
test('bound super-admin output uses the stable reference even when stale copied fields remain', () => {
  assert.equal(formatSuperAdminReference({ ...account, uoaSub: 'canonical-subject' }), 'uoa:canonical-subject')
})

type SelectorPrisma = Parameters<typeof resolveSuperAdminSelector>[0]
const fixture = (rows: Awaited<ReturnType<typeof resolveSuperAdminSelector>>[]) => ({ user: {
  findMany: async ({ where }: { where: Record<string, string | null> }) => rows.filter(row =>
    Object.entries(where).every(([key, value]) => row[key as keyof typeof row] === value)),
} }) as unknown as SelectorPrisma

test('stable selectors resolve bound principals without profile data and email cannot adopt a stale bound copy', async () => {
  const bound = { ...account, id: 'bound-id', uoaSub: 'canonical-subject' }
  const prisma = fixture([account, bound])
  assert.equal((await resolveSuperAdminSelector(prisma, 'uoa:canonical-subject')).id, bound.id)
  assert.equal((await resolveSuperAdminSelector(prisma, 'user:bound-id')).uoaSub, 'canonical-subject')
  const erasedProfile = { ...bound, email: null, displayName: null }
  assert.equal((await resolveSuperAdminSelector(fixture([erasedProfile]), 'uoa:canonical-subject')).id, bound.id)
  assert.equal((await resolveSuperAdminSelector(prisma, account.email)).id, account.id)
  await assert.rejects(resolveSuperAdminSelector(fixture([bound]), account.email), /No account found/)
})
test('missing, empty and ambiguous selectors cannot choose an arbitrary account', async () => {
  await assert.rejects(resolveSuperAdminSelector(fixture([]), 'uoa:missing'), /No account found/)
  await assert.rejects(resolveSuperAdminSelector(fixture([]), 'uoa:'), /exact account reference/)
  await assert.rejects(resolveSuperAdminSelector(fixture([account, { ...account, id: 'duplicate' }]), account.email), /ambiguous/)
})

test('an email selection cannot mutate an account whose identity binding changed after resolution', async () => {
  const prisma = { user: {
    findMany: async () => [account],
    updateMany: async (input: { where: unknown }) => {
      assert.deepEqual(input.where, { id: account.id, uoaSub: null, email: account.email })
      return { count: 0 }
    },
  } } as unknown as Parameters<typeof setSuperAdmin>[0]
  await assert.rejects(setSuperAdmin(prisma, account.email, true), /account reference changed/)
})
