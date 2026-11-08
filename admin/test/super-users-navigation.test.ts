import assert from 'node:assert/strict'
import test from 'node:test'
import { ADMIN_NAV, SUPER_USERS_PATH, getAdminHomeDoorways,
  isAdminNavItemVisible, type AdminNavViewer } from '../src/layouts/admin-shell/admin-nav-items'
import { surfaceParent, surfaceScreen, surfaceSeedChain } from '../src/navigation/surface-lookup'

const viewer: AdminNavViewer = { isOwner: false, isAdmin: false, isSuperAdmin: false,
  canManageOrganization: false, isUoaSession: true }

test('Super users owns the protected destinations and organisation roles cannot reveal them', () => {
  const group = ADMIN_NAV.find(item => item.id === 'advanced')!
  const children = group.items.filter(item => item.parentPath === SUPER_USERS_PATH)
  assert.equal(children.length, 11)
  for (const roles of [{}, { isOwner: true }, { isAdmin: true }, { canManageOrganization: true }]) {
    const person = { ...viewer, ...roles }
    for (const item of children) assert.equal(isAdminNavItemVisible(item, person), false, item.path)
    assert.equal(getAdminHomeDoorways(SUPER_USERS_PATH, person), null)
  }
  const platformUser = { ...viewer, isSuperAdmin: true }
  assert.equal(surfaceParent(SUPER_USERS_PATH)?.pathname, '/admin/advanced/tools')
  assert.equal(surfaceScreen(SUPER_USERS_PATH)?.depth, 2)
  assert.deepEqual(surfaceSeedChain('/admin/advanced/access-rules'),
    [SUPER_USERS_PATH, '/admin/advanced/tools', '/admin'])
  for (const item of children) {
    assert.equal(isAdminNavItemVisible(item, platformUser), true, item.path)
    assert.equal(surfaceParent(item.path)?.pathname, SUPER_USERS_PATH, item.path)
    assert.equal(surfaceScreen(item.path)?.depth, 3, item.path)
  }
  assert.deepEqual(getAdminHomeDoorways(SUPER_USERS_PATH, platformUser)?.destinations.map(item => item.path),
    children.map(item => item.path))
  assert.deepEqual(getAdminHomeDoorways('/admin/advanced/tools', platformUser)?.destinations.map(item => item.path),
    [SUPER_USERS_PATH])
  const owner = { ...viewer, isOwner: true }
  assert.equal(getAdminHomeDoorways('/admin/advanced/tools', owner), null)
  assert.deepEqual(getAdminHomeDoorways('/admin/advanced/tools', { ...owner, isSuperAdmin: true })
    ?.destinations.map(item => item.path), [SUPER_USERS_PATH])
})
