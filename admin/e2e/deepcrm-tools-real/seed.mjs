// The DeepCRM side of the real-stack check (`run.mjs`): the catalog entry, the
// team's CRM choice, its managed instance and a synced projection, written the
// way the product writes them.
//
// DeepCRM and UOA cannot be doubled on the wire: the connector's SSRF guard and
// the pinned UOA exchange refuse a loopback address (docs/standards/egress.md),
// and a probe needs a person's UOA sign-in this local stack does not have. So
// the Clients save's probe is played by its result: the list is DeepCRM's own
// `tools/list` as the fixture suite carries it (75 tools, eight groups, each
// with its `_meta` group and access class), projected by the one function
// enable, Refresh, Sync as me and the sweep call — `projectDeepCrmTeamTools`,
// under the product's transition lock, with the owner as the sync identity.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'

import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { DEEP_CRM_GROUPS } from '../deepcrm-tools/fixture-tools.ts'

const fromRepo = (path) => import(pathToFileURL(resolve(REPO_ROOT, path)).href)
const { projectDeepCrmTeamTools, runWithProductTransitionLock, syncNessieApps } =
  await fromRepo('packages/mcp-manage/dist/index.js')
// What a fresh install's deploy runs (`pnpm --filter @nessie/api sync:apps`): Nessie's apps, the public
// `deep-crm` entry and its App Store listing (slug, category, words) among them.
const { loadNessieAppManifest } = await fromRepo('packages/nessie-apps/dist/load.js')
const { DEEPCRM_CATALOG_ID } = await fromRepo('packages/schemas/dist/index.js')

export const UOA = { organizationId: 'uoa-org-deepcrm-e2e', teamId: 'uoa-team-deepcrm-e2e' }
export const MCP_URL = 'https://api.deepcrm.live/mcp'
export const ETAG = 'deepcrm-build-e2e-1'

/** DeepCRM's `tools/list` as the probe reads it: name, description, schema and the two `_meta` keys. */
export const deepCrmDescriptors = () => DEEP_CRM_GROUPS.flatMap((group, index) => group.tools.map(
  ([name, access, description]) => ({
    name,
    description,
    inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
    meta: {
      'live.deepcrm/group': { id: group.id, label: group.label, order: index + 1 },
      'live.deepcrm/access': access,
    },
  }),
))

/**
 * The catalog entry, the team bound to its UOA team as a UOA-linked team is,
 * and the owner a member of it — the Clients rule (`visibleCommsTeamIds`)
 * shows a team's DeepCRM to its members.
 */
export const prepareTeam = async (prisma, { teamId, ownerId }) => {
  await syncNessieApps(prisma, loadNessieAppManifest(), { deepCrmMcpUrl: MCP_URL })
  await prisma.team.update({
    where: { id: teamId },
    data: { externalOrgId: UOA.organizationId, externalTeamId: UOA.teamId },
  })
  const member = await prisma.teamMember.findFirst({ where: { teamId, userId: ownerId } })
  if (!member) await prisma.teamMember.create({ data: { teamId, userId: ownerId } })
}

/** The Clients save's authority row: DeepCRM is the team's CRM. */
export const chooseDeepCrm = (prisma, { organizationId, teamId }) => prisma.commsCrmAuthority.upsert({
  where: { organizationId_teamId: { organizationId, teamId } },
  create: {
    organizationId, teamId, provider: 'deepcrm', connectionRef: DEEPCRM_CATALOG_ID,
    externalOrgId: UOA.organizationId, externalTeamId: UOA.teamId,
    objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'email',
  },
  update: { provider: 'deepcrm' },
})

/**
 * The team's managed instance and its synced projection, as the authority
 * save's `enableDeepCrmForTeam` leaves them: the instance on the public entry,
 * every DeepCRM tool a registry row carrying its class, the enablement on with
 * the owner as the sync identity.
 */
export const projectTeam = async (prisma, { organizationId, teamId, ownerId }) => {
  const instance = await prisma.mcpServerInstance.create({
    data: {
      catalogEntryId: DEEPCRM_CATALOG_ID, organizationId, scopeType: 'team', scopeId: teamId,
      credentialRef: 'DEEPCRM_MCP_APP_KEY', installedBy: ownerId, lifecycleState: 'pending_setup',
      transportConfig: { transport: 'http', url: MCP_URL },
    },
  })
  const now = new Date()
  const result = await prisma.$transaction((tx) => runWithProductTransitionLock(
    tx, { organizationId, teamId, productSlug: 'deep-crm' },
    (lockTx) => projectDeepCrmTeamTools(lockTx, {
      organizationId, teamId, instanceId: instance.id,
      descriptors: deepCrmDescriptors(), toolListEtag: ETAG,
      guides: [{ id: 'filtering', title: 'Filtering', text: 'Filter with crm_records_query operators.', etag: null }],
      syncIdentity: {
        userId: ownerId, subject: `uoa-${ownerId}`, tokenVersion: 1,
        organizationId: UOA.organizationId, teamId: UOA.teamId, capturedAt: now.toISOString(),
      },
      now,
    }),
  ), { timeout: 60_000 })
  return { instanceId: instance.id, result }
}

/** Move the stored sync state: the sweep's outcomes, written where the sweep writes them. */
export const setSyncState = async (prisma, { organizationId, teamId }, change) => {
  const key = { organizationId_teamId_productSlug: { organizationId, teamId, productSlug: 'deep-crm' } }
  const row = await prisma.productTeamEnablement.findUniqueOrThrow({ where: key })
  const metadata = structuredClone(row.metadata)
  const now = new Date().toISOString()
  if (change === 'unsynced') {
    // A team that chose DeepCRM before agent tools existed: no sync state at all.
    await prisma.productTeamEnablement.update({ where: key, data: { metadata: { authority: 'comms_crm_authority' } } })
    return row.metadata
  }
  if (typeof change === 'object' && change.restore) {
    await prisma.productTeamEnablement.update({ where: key, data: { metadata: change.restore } })
    return change.restore
  }
  const sync = metadata.sync
  // Moved now, so the embedded worker's six-hourly sweep leaves the team alone meanwhile.
  sync.lastAttemptAt = now
  if (change === 'ok') Object.assign(sync, { health: 'ok', healthReason: null, lastSyncedAt: now })
  if (change === 'needs_reauthorization') {
    Object.assign(sync, { health: 'needs_reauthorization', healthReason: 'uoa_refused' })
    sync.healthRevision += 1
  }
  if (change === 'unavailable') {
    Object.assign(sync, { health: 'unavailable', healthReason: 'deepcrm_unreachable' })
    sync.healthRevision += 1
  }
  await prisma.productTeamEnablement.update({ where: key, data: { metadata } })
  return metadata
}

/** A second person in the organisation and the team: the one a run acts for in case 49. */
export const seedPerson = async (prisma, { organizationId, teamId }, displayName) => {
  const user = await prisma.user.create({
    data: { displayName, email: `deepcrm-real-${displayName.toLowerCase()}-${randomUUID().slice(0, 8)}@example.test` },
  })
  await prisma.organizationMember.create({ data: { organizationId, userId: user.id, role: 'member' } })
  await prisma.teamMember.create({ data: { teamId, userId: user.id } })
  return user
}
