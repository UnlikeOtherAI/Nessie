import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { PrismaClient, type AgentAccessScope } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { scopesForCapabilities } from '@nessie/schemas/google-capabilities'
import {
  deleteProgramMailboxGrants,
  disconnectOwnedCommsConnection,
  transferPrivateMailbox,
} from '@nessie/team-admin'

import { decideAgentAuthorization } from '../src/services/mcp-agent/authorization-decision.js'
import { exchangeAuthorizationCode, startOAuthAuthorization } from '../src/services/mcp-agent/authorization-code.js'
import {
  authorizationTeamsProgress,
  finishAgentAuthorization,
  recordAuthorizationTeam,
} from '../src/services/mcp-agent/authorization-teams.js'
import {
  loadPendingAuthorization,
  redeemDeviceAuthorization,
  startDeviceAuthorization,
} from '../src/services/mcp-agent/device-authorization.js'
import { refreshAgentAccessCredential } from '../src/services/mcp-agent/oauth-tokens.js'
import { clientsMailboxConnectTools } from '../src/mcp/tools/clients-mailbox-connect.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { listCredentialMailboxesForOwner, listGrantedMailboxes } from '../src/services/mcp-agent/mailbox-grants.js'
import {
  listSelectableMailboxes,
  MailboxSelectionError,
  verifyMailboxSelections,
} from '../src/services/mcp-agent/mailbox-selection.js'

// The properties pinned here are the ones that keep a connected program from
// reading more mail than its person chose: nothing without `mail_read` and an
// explicit selection, a selection bound to the exact source shown, and grants
// that stop for good once the source moves (docs/plans/2026-11-23-mailbox-mcp.md).
const dbTest = process.env.DATABASE_URL ? test : test.skip
const SECRET = 'mailbox-grants-test-secret'
const gmailRead = scopesForCapabilities(['gmail.read'])

const imap = {
  imapHost: 'mail.example.test', imapPort: 993, smtpHost: 'mail.example.test', smtpPort: 465,
  smtpSecurity: 'tls' as const, username: 'mail-user',
}

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `mail-mcp-${randomUUID()}` } })
  const [owner, teammate, outsider] = await Promise.all(['owner', 'teammate', 'outsider'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${randomUUID()}@example.test` } })))
  assert(owner && teammate && outsider)
  const project = await prisma.project.create({ data: { name: 'Mail', organizationId: organization.id } })
  const otherProject = await prisma.project.create({ data: { name: 'Other', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Support team', projectId: project.id } })
  const otherTeam = await prisma.team.create({ data: { name: 'Other team', projectId: otherProject.id } })
  for (const user of [owner, teammate, outsider]) {
    await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'member', userId: user.id } })
  }
  for (const [teamId, projectId] of [[team.id, project.id], [otherTeam.id, otherProject.id]] as const) {
    for (const user of [owner, teammate]) {
      await prisma.teamMember.create({ data: { role: 'member', teamId, userId: user.id } })
      await prisma.projectMember.create({ data: { projectId, role: 'member', userId: user.id } })
    }
  }
  const personal = await prisma.mailboxConnection.create({ data: { ...imap, address: `work-${randomUUID()}@example.test`,
    label: 'Work', organizationId: organization.id, ownerUserId: owner.id, createdByUserId: owner.id } })
  const shared = await prisma.mailboxConnection.create({ data: { ...imap, address: `support-${randomUUID()}@example.test`,
    label: 'Support', organizationId: organization.id, teamId: team.id, createdByUserId: owner.id } })
  const clientsOnly = await prisma.mailboxConnection.create({ data: { ...imap, clientsOnly: true,
    address: `clients-${randomUUID()}@example.test`, label: 'Clients only', organizationId: organization.id,
    teamId: team.id, createdByUserId: owner.id } })
  const othersPrivate = await prisma.mailboxConnection.create({ data: { ...imap,
    address: `teammate-${randomUUID()}@example.test`, label: 'Teammate private', organizationId: organization.id,
    ownerUserId: teammate.id, createdByUserId: teammate.id } })
  const gmail = await prisma.commsConnection.create({ data: { externalTenantId: 'google', grantedScopes: gmailRead,
    externalUserId: `owner-${randomUUID()}@gmail.test`, organizationId: organization.id, ownerUserId: owner.id,
    provider: 'google', providerAccountId: `sub-${randomUUID()}`, teamId: team.id } })
  const unpinnedGmail = await prisma.commsConnection.create({ data: { externalTenantId: 'google',
    grantedScopes: gmailRead, externalUserId: `legacy-${randomUUID()}@gmail.test`, organizationId: organization.id,
    ownerUserId: owner.id, provider: 'google', teamId: team.id } })
  t.after(async () => {
    await prisma.agentAccessCredential.deleteMany({ where: { organizationId: organization.id } })
    await prisma.agentAuthorizationRequest.deleteMany({ where: { approvedOrganizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, teammate.id, outsider.id] } } })
    await prisma.$disconnect()
  })
  const actorIn = (userId: string, teamId: string, projectId: string, credentialId?: string): AuthorizedActionContext =>
    AuthorizedActionContextSchema.parse({
      actionContext: { requestId: randomUUID(), ...(credentialId ? { agentCredentialId: credentialId } : {}) },
      actor: { actorId: userId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: organization.id, projectId, teamId },
    })
  return { prisma, organization, owner, teammate, outsider, project, otherProject, team, otherTeam, personal,
    shared, clientsOnly, othersPrivate, gmail, unpinnedGmail, actorIn }
}

type Fixture = Awaited<ReturnType<typeof fixture>>

const pairDevice = async (f: Fixture, input: {
  requested: AgentAccessScope[]; approved: AgentAccessScope[]; tokens?: string[]
}) => {
  const clientName = `device-${randomUUID()}`
  const started = await startDeviceAuthorization(f.prisma, { clientName, scopes: input.requested })
  const pending = await loadPendingAuthorization(f.prisma, started.userCode)
  assert.ok(pending)
  const approver = f.actorIn(f.owner.id, f.team.id, f.project.id)
  const mailboxes = await verifyMailboxSelections(f.prisma, approver, input.tokens ?? [], SECRET)
  await decideAgentAuthorization(f.prisma, { approve: true, approvedScopes: input.approved, grant: 'device_code',
    mailboxes, organizationId: f.organization.id, projectId: f.project.id, requestId: pending.id,
    teamId: f.team.id, userId: f.owner.id })
  const issued = await redeemDeviceAuthorization(f.prisma, { deviceCode: started.deviceCode })
  assert.equal(issued.kind, 'issued')
  if (issued.kind !== 'issued') throw new Error('not issued')
  return issued.credential
}

const tokensFor = async (f: Fixture, accountIds: string[]) => {
  const listed = await listSelectableMailboxes(f.prisma, f.actorIn(f.owner.id, f.team.id, f.project.id), SECRET)
  return accountIds.map((id) => listed.find((mailbox) => mailbox.accountId === id)!.selectionToken)
}

dbTest('after binding a team to UOA, only fresh roles for that exact team admit shared mail', async t => {
  const f = await fixture(t)
  const issued = await pairDevice(f, { approved: ['mail_read'], requested: ['mail_read'],
    tokens: await tokensFor(f, [f.shared.id]) })
  const program = f.actorIn(f.owner.id, f.team.id, f.project.id, issued.credential.id)
  const externalOrgId = randomUUID()
  const externalTeamId = randomUUID()
  await f.prisma.organization.update({ where: { id: f.organization.id }, data: { externalOrgId } })
  await f.prisma.team.update({ where: { id: f.team.id }, data: { externalOrgId, externalTeamId } })
  assert.deepEqual(await listGrantedMailboxes(f.prisma, program), [])
  program.actionContext.uoaTeamRoles = { [randomUUID()]: 'owner' }
  assert.deepEqual(await listGrantedMailboxes(f.prisma, program), [])
  program.actionContext.uoaTeamRoles = { [externalTeamId]: 'member' }
  const live = await listGrantedMailboxes(f.prisma, program)
  assert.deepEqual(live.map(row => row.accountId), [f.shared.id])
})

dbTest('the picker offers only the person\'s readable, pinnable sources in the selected team', async (t) => {
  const f = await fixture(t)
  const listed = await listSelectableMailboxes(f.prisma, f.actorIn(f.owner.id, f.team.id, f.project.id), SECRET)
  assert.deepEqual(listed.map(({ accountId, scope, source }) => ({ accountId, scope, source }))
    .sort((a, b) => a.accountId.localeCompare(b.accountId)), [
    { accountId: f.gmail.id, scope: 'personal', source: 'gmail' },
    { accountId: f.personal.id, scope: 'personal', source: 'mailbox' },
    { accountId: f.shared.id, scope: 'shared', source: 'mailbox' },
  ].sort((a, b) => a.accountId.localeCompare(b.accountId)))
  assert.ok(listed.every((mailbox) => mailbox.selectionToken.length > 20 && mailbox.address.includes('@')))
  // The other team sees the private IMAP account but never this team's shared one or Gmail.
  const other = await listSelectableMailboxes(f.prisma,
    f.actorIn(f.owner.id, f.otherTeam.id, f.otherProject.id), SECRET)
  assert.deepEqual(other.map(({ accountId }) => accountId), [f.personal.id])
  const outsider = await listSelectableMailboxes(f.prisma, f.actorIn(f.outsider.id, f.team.id, f.project.id), SECRET)
  assert.deepEqual(outsider, [])
})

dbTest('selection proofs bind the person, team, source and generation exactly', async (t) => {
  const f = await fixture(t)
  const [token] = await tokensFor(f, [f.personal.id])
  assert.ok(token)
  const owner = f.actorIn(f.owner.id, f.team.id, f.project.id)
  const reject = (actor: AuthorizedActionContext, tokens: string[]) =>
    assert.rejects(verifyMailboxSelections(f.prisma, actor, tokens, SECRET), MailboxSelectionError)
  await reject(f.actorIn(f.teammate.id, f.team.id, f.project.id), [token])
  await reject(f.actorIn(f.owner.id, f.otherTeam.id, f.otherProject.id), [token])
  await reject(owner, [token, token])
  await reject(owner, [`${token.slice(0, -2)}xx`])
  await assert.rejects(verifyMailboxSelections(f.prisma, owner, [token], 'another-secret'), MailboxSelectionError)
  await assert.rejects(verifyMailboxSelections(f.prisma, owner, [token], SECRET, Date.now() + 11 * 60_000),
    MailboxSelectionError)
  const [verified] = await verifyMailboxSelections(f.prisma, owner, [token], SECRET)
  assert.equal(verified?.accountId, f.personal.id)
  // A password reauthorization advances the generation: the shown proof no longer selects anything.
  await f.prisma.mailboxConnection.update({ where: { id: f.personal.id },
    data: { ownershipRevision: { increment: 1 } } })
  await reject(owner, [token])
})

dbTest('a device program reads exactly its selected mailboxes in its one team', async (t) => {
  const f = await fixture(t)
  const tokens = await tokensFor(f, [f.personal.id, f.shared.id, f.gmail.id])
  const minted = await pairDevice(f, { requested: ['boards_read', 'mail_read'], approved: ['boards_read', 'mail_read'],
    tokens })
  assert.deepEqual(minted.credential.scopes, ['boards_read', 'mail_read'])
  const program = f.actorIn(f.owner.id, f.team.id, f.project.id, minted.credential.id)
  const granted = await listGrantedMailboxes(f.prisma, program)
  assert.deepEqual(granted.map(({ accountId }) => accountId).sort(), [f.gmail.id, f.personal.id, f.shared.id].sort())
  assert.equal(new Set(granted.map(({ grantId }) => grantId)).size, 3)
  // A mailbox connected afterwards is never added.
  await f.prisma.mailboxConnection.create({ data: { ...imap, address: `later-${randomUUID()}@example.test`,
    label: 'Later', organizationId: f.organization.id, ownerUserId: f.owner.id, createdByUserId: f.owner.id } })
  assert.equal((await listGrantedMailboxes(f.prisma, program)).length, 3)
  // The private account has no team id; its grant still belongs to the approving team only.
  assert.deepEqual(await listGrantedMailboxes(f.prisma,
    f.actorIn(f.owner.id, f.otherTeam.id, f.otherProject.id, minted.credential.id)), [])
  // The person's own session, the teammate's and a session without the credential read nothing as the program.
  assert.deepEqual(await listGrantedMailboxes(f.prisma, f.actorIn(f.owner.id, f.team.id, f.project.id)), [])
  assert.deepEqual(await listGrantedMailboxes(f.prisma,
    f.actorIn(f.teammate.id, f.team.id, f.project.id, minted.credential.id)), [])
  // The owner's view lists them without the grant reference; another person's view reads as absent.
  const own = await listCredentialMailboxesForOwner(f.prisma, f.actorIn(f.owner.id, f.team.id, f.project.id),
    minted.credential.id)
  assert.equal(own?.length, 3)
  assert.ok(own?.every((mailbox) => !('grantId' in mailbox)))
  assert.equal(await listCredentialMailboxesForOwner(f.prisma, f.actorIn(f.teammate.id, f.team.id, f.project.id),
    minted.credential.id), null)
  // Revocation stops every read.
  await f.prisma.agentAccessCredential.update({ where: { id: minted.credential.id }, data: { revokedAt: new Date() } })
  assert.deepEqual(await listGrantedMailboxes(f.prisma, program), [])
})

dbTest('selections need mail_read requested and approved; legacy credentials read nothing', async (t) => {
  const f = await fixture(t)
  const tokens = await tokensFor(f, [f.personal.id])
  const unticked = await pairDevice(f, { requested: ['boards_read', 'mail_read'], approved: ['boards_read'], tokens })
  const grantCount = (credentialId: string) =>
    f.prisma.agentAccessCredentialMailbox.count({ where: { credentialId } })
  assert.equal(await grantCount(unticked.credential.id), 0)
  const unrequested = await pairDevice(f, { requested: ['boards_read'], approved: ['boards_read', 'mail_read'], tokens })
  assert.deepEqual(unrequested.credential.scopes, ['boards_read'])
  assert.equal(await grantCount(unrequested.credential.id), 0)
  // A grant row on a credential without the scope (a legacy or narrowed credential) is inert.
  await f.prisma.agentAccessCredentialMailbox.create({ data: { credentialId: unrequested.credential.id,
    teamId: f.team.id, source: 'mailbox', mailboxConnectionId: f.personal.id, ownerUserId: f.owner.id, sourceRevision: 0 } })
  assert.deepEqual(await listGrantedMailboxes(f.prisma,
    f.actorIn(f.owner.id, f.team.id, f.project.id, unrequested.credential.id)), [])
  const empty = await pairDevice(f, { requested: ['mail_read'], approved: ['mail_read'] })
  assert.deepEqual(await listGrantedMailboxes(f.prisma,
    f.actorIn(f.owner.id, f.team.id, f.project.id, empty.credential.id)), [])
})

dbTest('a source that moves between approval and mint is dropped, never re-bound', async (t) => {
  const f = await fixture(t)
  const tokens = await tokensFor(f, [f.personal.id, f.gmail.id])
  const clientName = `device-${randomUUID()}`
  const started = await startDeviceAuthorization(f.prisma, { clientName, scopes: ['mail_read'] })
  const pending = await loadPendingAuthorization(f.prisma, started.userCode)
  assert.ok(pending)
  const mailboxes = await verifyMailboxSelections(f.prisma,
    f.actorIn(f.owner.id, f.team.id, f.project.id), tokens, SECRET)
  await decideAgentAuthorization(f.prisma, { approve: true, approvedScopes: ['mail_read'], grant: 'device_code', mailboxes,
    organizationId: f.organization.id, projectId: f.project.id, requestId: pending.id, teamId: f.team.id,
    userId: f.owner.id })
  await f.prisma.commsConnection.update({ where: { id: f.gmail.id },
    data: { authorizationRevision: { increment: 1 } } })
  const issued = await redeemDeviceAuthorization(f.prisma, { deviceCode: started.deviceCode })
  assert.equal(issued.kind, 'issued')
  if (issued.kind !== 'issued') return
  const granted = await listGrantedMailboxes(f.prisma,
    f.actorIn(f.owner.id, f.team.id, f.project.id, issued.credential.credential.id))
  assert.deepEqual(granted.map(({ accountId }) => accountId), [f.personal.id])
})

dbTest('an account that has to sign in again keeps answering for its past sends, and for nothing else', async (t) => {
  const f = await fixture(t)
  const minted = await pairDevice(f, { requested: ['mail_read', 'mail_send'], approved: ['mail_read', 'mail_send'],
    tokens: await tokensFor(f, [f.personal.id, f.gmail.id]) })
  const program = f.actorIn(f.owner.id, f.team.id, f.project.id, minted.credential.id)
  const ids = async (reach?: 'usable' | 'known', inherit = false) =>
    (await listGrantedMailboxes(f.prisma, program, inherit, reach)).map(({ accountId }) => accountId).sort()
  const both = [f.gmail.id, f.personal.id].sort()
  await f.prisma.mailboxConnection.update({ where: { id: f.personal.id }, data: { status: 'needs_reauthorization' } })
  await f.prisma.commsConnection.update({ where: { id: f.gmail.id }, data: { status: 'needs_reauthorization' } })
  assert.deepEqual([await ids(), await ids('usable')], [[], []])
  assert.deepEqual(await ids('known'), both)
  assert.deepEqual((await listGrantedMailboxes(f.prisma, program, false, 'known'))
    .map(({ canCompose, canSend }) => [canCompose, canSend]), [[false, false], [false, false]])
  assert.deepEqual(await ids('known', true), [...both, f.shared.id].sort(), 'an inherited account answers alike')

  // The same generation rule as for every other use: a new sign-in needs a new approval.
  await f.prisma.mailboxConnection.update({
    where: { id: f.personal.id }, data: { ownershipRevision: { increment: 1 } },
  })
  assert.deepEqual(await ids('known'), [f.gmail.id])
  await f.prisma.commsConnection.update({ where: { id: f.gmail.id }, data: { status: 'disconnected' } })
  assert.deepEqual(await ids('known'), [])
})

dbTest('transfer, disconnect and reauthorization end grants for good', async (t) => {
  const f = await fixture(t)
  const tokens = await tokensFor(f, [f.personal.id, f.shared.id, f.gmail.id])
  const minted = await pairDevice(f, { requested: ['mail_read'], approved: ['mail_read'], tokens })
  const program = f.actorIn(f.owner.id, f.team.id, f.project.id, minted.credential.id)
  const ids = async () => (await listGrantedMailboxes(f.prisma, program)).map(({ accountId }) => accountId).sort()

  // A team mailbox reauthorized in place advances its generation; the old grant stays inert.
  await f.prisma.mailboxConnection.update({ where: { id: f.shared.id }, data: { ownershipRevision: { increment: 1 } } })
  assert.deepEqual(await ids(), [f.gmail.id, f.personal.id].sort())

  // Transfer away and back: the grant is deleted and the generation never returns to the consented one.
  const transfer = { connectionId: f.personal.id, organizationId: f.organization.id, ownerUserId: f.owner.id,
    recipientUserId: f.teammate.id, teamId: f.team.id, requestId: randomUUID() }
  await transferPrivateMailbox(f.prisma, transfer, { authorizeRecipient: async () => true })
  assert.equal(await f.prisma.agentAccessCredentialMailbox.count({ where: { mailboxConnectionId: f.personal.id } }), 0)
  await transferPrivateMailbox(f.prisma, { ...transfer, ownerUserId: f.teammate.id, recipientUserId: f.owner.id,
    requestId: randomUUID() }, { authorizeRecipient: async () => true })
  assert.deepEqual(await ids(), [f.gmail.id])

  // Disconnecting Gmail deletes its grants; the program's other access is untouched.
  await disconnectOwnedCommsConnection(f.prisma, { connectionId: f.gmail.id, encryptionSecret: SECRET,
    organizationId: f.organization.id, teamId: f.team.id, userId: f.owner.id })
  assert.equal(await f.prisma.agentAccessCredentialMailbox.count({ where: { commsConnectionId: f.gmail.id } }), 0)
  assert.deepEqual(await ids(), [])
  const credential = await f.prisma.agentAccessCredential.findUniqueOrThrow({ where: { id: minted.credential.id } })
  assert.equal(credential.revokedAt, null)
  // Mailbox credentials and the sources themselves survive a program's grant removal.
  await deleteProgramMailboxGrants(f.prisma, { mailboxConnectionId: f.shared.id })
  assert.ok(await f.prisma.mailboxConnection.findUnique({ where: { id: f.shared.id } }))
})

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url')
  return { challenge: createHash('sha256').update(verifier).digest('base64url'), verifier }
}

dbTest('OAuth requests mail_read on omitted scope, narrows explicit scope, and grants per team', async (t) => {
  const f = await fixture(t)
  const redirectUri = 'https://client.example.test/callback'
  const client = await f.prisma.agentOAuthClient.create({ data: { clientName: `oauth-${randomUUID()}`,
    redirectUris: [redirectUri], tokenEndpointAuthMethod: 'none' } })
  t.after(() => f.prisma.agentOAuthClient.deleteMany({ where: { id: client.id } }).then(() => undefined))
  const start = async (scope?: string) => {
    const { challenge, verifier } = pkce()
    const started = await startOAuthAuthorization(f.prisma, { client, redirectUri, resourceOrigins: [],
      query: { code_challenge: challenge, code_challenge_method: 'S256', response_type: 'code',
        ...(scope ? { scope } : {}) } })
    assert.ok('requestId' in started)
    return { requestId: started.requestId, verifier }
  }
  const narrow = await start('boards_read')
  assert.deepEqual((await f.prisma.agentAuthorizationRequest.findUniqueOrThrow({ where: { id: narrow.requestId } }))
    .requestedScopes, ['boards_read'])

  const omitted = await start()
  const requested = (await f.prisma.agentAuthorizationRequest.findUniqueOrThrow({ where: { id: omitted.requestId } }))
    .requestedScopes
  assert.ok(requested.includes('mail_read'))
  assert.ok(!requested.includes('coding_sessions_read'))

  const home = f.actorIn(f.owner.id, f.team.id, f.project.id)
  const homeTokens = await tokensFor(f, [f.shared.id])
  await decideAgentAuthorization(f.prisma, { approve: true, approvedScopes: ['boards_read', 'mail_read'],
    grant: 'authorization_code', mailboxes: await verifyMailboxSelections(f.prisma, home, homeTokens, SECRET),
    organizationId: f.organization.id, pendingTeams: [{ organizationRef: f.organization.id, teamRef: f.otherTeam.id }],
    projectId: f.project.id, requestId: omitted.requestId, teamId: f.team.id, userId: f.owner.id })
  const progress = await authorizationTeamsProgress(f.prisma, { requestId: omitted.requestId, userId: f.owner.id })
  assert.equal(progress?.mailRead, true)

  // The further team's picker runs from a session in that team; the home team's proof is refused there.
  const other = f.actorIn(f.owner.id, f.otherTeam.id, f.otherProject.id)
  await assert.rejects(verifyMailboxSelections(f.prisma, other, homeTokens, SECRET), MailboxSelectionError)
  const otherList = await listSelectableMailboxes(f.prisma, other, SECRET)
  const otherSelections = await verifyMailboxSelections(f.prisma, other,
    otherList.filter(({ accountId }) => accountId === f.personal.id)
      .map(({ selectionToken }) => selectionToken), SECRET)
  const recorded = await recordAuthorizationTeam(f.prisma, { actorContext: other, mailboxes: otherSelections,
    requestId: omitted.requestId })
  assert.equal(recorded.kind, 'recorded')
  const finished = await finishAgentAuthorization(f.prisma, { requestId: omitted.requestId, userId: f.owner.id })
  assert.ok(finished)

  const exchanged = await exchangeAuthorizationCode(f.prisma, { client, code: finished.code,
    codeVerifier: omitted.verifier, redirectUri, resource: undefined, resourceOrigins: [] })
  assert.equal(exchanged.kind, 'issued')
  if (exchanged.kind !== 'issued') return
  const credentialId = exchanged.credential.credential.id
  const inHome = await listGrantedMailboxes(f.prisma, f.actorIn(f.owner.id, f.team.id, f.project.id, credentialId))
  const inOther = await listGrantedMailboxes(f.prisma,
    f.actorIn(f.owner.id, f.otherTeam.id, f.otherProject.id, credentialId))
  assert.deepEqual(inHome.map(({ accountId }) => accountId), [f.shared.id])
  assert.deepEqual(inOther.map(({ accountId }) => accountId), [f.personal.id])

  // Refresh rotates tokens on the same credential: the same grants, the same grant references.
  assert.ok(exchanged.credential.refreshToken)
  const refreshed = await refreshAgentAccessCredential(f.prisma, { client,
    refreshToken: exchanged.credential.refreshToken!, scope: undefined })
  assert.equal(refreshed.kind, 'issued')
  const afterRefresh = await listGrantedMailboxes(f.prisma,
    f.actorIn(f.owner.id, f.team.id, f.project.id, credentialId))
  assert.deepEqual(afterRefresh.map(({ grantId }) => grantId), inHome.map(({ grantId }) => grantId))
  // A refresh cannot add a scope the credential was not granted.
  const narrowed = await refreshAgentAccessCredential(f.prisma, { client,
    refreshToken: refreshed.kind === 'issued' ? refreshed.credential.refreshToken! : '', scope: 'mail_read calendar_write' })
  assert.equal(narrowed.kind, 'invalid_scope')
})

dbTest('account inheritance follows current mail rights, membership and credential revocation', async t => {
  const f = await fixture(t)
  const issued = await pairDevice(f, { approved: ['clients_read'], requested: ['clients_read'] })
  const clientsOnly = f.actorIn(f.owner.id, f.team.id, f.project.id, issued.credential.id)
  assert.deepEqual(await listGrantedMailboxes(f.prisma, clientsOnly, true), [])
  const mail = await pairDevice(f, { approved: ['mail_read'], requested: ['mail_read'] })
  const restricted = f.actorIn(f.owner.id, f.team.id, f.project.id, mail.credential.id)
  const ids = async () => new Set((await listGrantedMailboxes(f.prisma, restricted, true)).map(row => row.accountId))
  assert.deepEqual(await listGrantedMailboxes(f.prisma, restricted), [])
  assert.deepEqual(await ids(), new Set([f.personal.id, f.shared.id, f.gmail.id]))
  await f.prisma.commsConnection.update({ where: { id: f.gmail.id }, data: { disabledCapabilities: ['gmail.read'] } })
  await f.prisma.mailboxConnection.update({ where: { id: f.personal.id }, data: { status: 'disabled' } })
  assert.deepEqual(await ids(), new Set([f.shared.id]))
  const membership = { teamId: f.team.id, userId: f.owner.id }
  await f.prisma.teamMember.deleteMany({ where: membership })
  assert.deepEqual(await ids(), new Set())
  await f.prisma.teamMember.create({ data: { ...membership, role: 'member' } })
  assert.deepEqual(await ids(), new Set([f.shared.id]))
  await f.prisma.agentAccessCredential.update({ where: { id: mail.credential.id }, data: { revokedAt: new Date() } })
  assert.deepEqual(await ids(), new Set())
})

dbTest('OAuth result discovery is specific to the initiating program and live receipt', async t => {
  const f = await fixture(t)
  const issued = await pairDevice(f, { approved: ['clients_read'], requested: ['clients_read'] })
  const actorContext = f.actorIn(f.owner.id, f.team.id, f.project.id, issued.credential.id)
  const result = clientsMailboxConnectTools().find(tool => tool.name === 'nessie_clients_channel_connect_get')!
  const call = () => result.run({ prisma: f.prisma, actorContext, scopes: ['clients_read'] } as McpToolContext,
    { provider: 'google' }) as Promise<{ connections: { id: string }[] }>
  const ids = async () => (await call()).connections.map(connection => connection.id)
  assert.deepEqual(await ids(), [])
  const token = randomUUID()
  const payload = { teamId: f.team.id, createdConnectionId: f.gmail.id,
    authorizationOrigin: { actionContext: { agentCredentialId: randomUUID() } } }
  await f.prisma.commsOAuthState.create({ data: {
    token, organizationId: f.organization.id, userId: f.owner.id, provider: 'google',
    consumedAt: new Date(), expiresAt: new Date(Date.now() + 60_000), payload,
  } })
  assert.deepEqual(await ids(), [])
  payload.authorizationOrigin.actionContext.agentCredentialId = issued.credential.id
  await f.prisma.commsOAuthState.update({ where: { token }, data: { payload } })
  assert.deepEqual(await ids(), [f.gmail.id])
  await f.prisma.commsConnection.update({ where: { id: f.gmail.id },
    data: { authorizationRevision: { increment: 1 } } })
  assert.deepEqual(await ids(), [])
})
