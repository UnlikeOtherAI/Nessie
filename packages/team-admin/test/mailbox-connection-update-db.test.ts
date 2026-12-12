import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { AT_REST_SECRET_PURPOSE, openSecret, sealSecret } from '@nessie/comms-connect'
import { PrismaClient } from '@prisma/client'

import {
  loadEditableMailboxConnection,
  mailboxEditAuthority,
  readEditableMailboxConnection,
  updateMailboxConnection,
} from '../src/mailbox-connection-update.js'
import { adoptableClientsMailbox, adoptClientsMailboxAsPrivate } from '../src/mailbox-adopt.js'
import { MailboxConnectionError, type resolveMailboxSignIn } from '../src/mailbox-connections.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const key = 'mailbox-connection-update-isolated-test-key'

type SignIn = Parameters<typeof resolveMailboxSignIn>[0]

/** Stands in for the mail servers: records what was dialled and answers as they would. */
const servers = (refuse?: MailboxConnectionError) => {
  const dialled: SignIn[] = []
  const resolveSignIn: typeof resolveMailboxSignIn = async (input) => {
    dialled.push(input)
    if (refuse) throw refuse
    return {
      imap: { host: input.imapHost ?? 'imap.resolved.test', port: input.imapPort ?? 993,
        security: input.imapSecurity ?? 'tls' },
      password: input.password,
      smtp: { host: input.smtpHost ?? 'smtp.resolved.test', port: input.smtpPort ?? 587,
        security: input.smtpSecurity ?? 'starttls' },
      username: input.username ?? input.address,
    }
  }
  return { dialled, resolveSignIn }
}

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `mail-edit-${randomUUID()}` } })
  const users = await Promise.all(['owner', 'member', 'admin', 'outsider'].map((name) => prisma.user.create({ data: {
    displayName: name, email: `${name}-${randomUUID()}@example.test`,
  } })))
  const [owner, member, admin, outsider] = users
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Mail edit' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Mail team' } })
  for (const user of users) await prisma.organizationMember.create({ data: {
    organizationId: organization.id, userId: user.id, role: user === admin ? 'admin' : 'member',
  } })
  for (const user of [owner, member, admin]) await prisma.teamMember.create({ data: {
    teamId: team.id, userId: user.id, role: 'member',
  } })
  const mailbox = (data: { address: string; ownerUserId?: string; teamId?: string; clientsOnly?: boolean;
    createdByUserId: string; label: string }) => prisma.mailboxConnection.create({ data: {
    organizationId: organization.id, username: data.address, imapHost: 'imap.example.test', imapPort: 993,
    smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls', ...data,
    credentialSecretCiphertext: sealSecret(key, 'stored-password', AT_REST_SECRET_PURPOSE.mailboxCredential),
  } })
  const channel = (mailboxConnectionId: string, address: string, label: string, grantRequired: boolean) =>
    prisma.commsEndpoint.create({ data: {
      organizationId: organization.id, teamId: team.id, provider: 'email', externalAccountId: address, address, label,
      grantRequired, mailboxConnectionId,
      grants: { create: { userId: member.id, role: 'manager', grantedByUserId: member.id } },
    } })
  const personal = await mailbox({ address: `me-${randomUUID()}@example.test`, ownerUserId: owner.id,
    createdByUserId: owner.id, label: 'Work mail' })
  const shared = await mailbox({ address: `support-${randomUUID()}@example.test`, teamId: team.id,
    createdByUserId: admin.id, label: 'Support' })
  const clients = await mailbox({ address: `sales-${randomUUID()}@example.test`, teamId: team.id,
    clientsOnly: true, createdByUserId: member.id, label: 'Sales' })
  const clientsChannel = await channel(clients.id, clients.address, clients.label, true)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
    await prisma.$disconnect()
  })
  const as = (user: { id: string }, role = 'member') => ({ role, teamId: team.id, userId: user.id })
  const target = (connection: { id: string }, actor: ReturnType<typeof as>) =>
    ({ actor, connectionId: connection.id, organizationId: organization.id })
  return { prisma, organization, team, owner, member, admin, outsider, personal, shared, clients, clientsChannel,
    channel, as, target }
}

const password = async (prisma: PrismaClient, connectionId: string) => openSecret(key,
  (await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: connectionId } })).credentialSecretCiphertext!,
  AT_REST_SECRET_PURPOSE.mailboxCredential)

dbTest('a rename is saved without dialling, and renames the Clients channel with it', async (t) => {
  const f = await fixture(t)
  const mail = servers()
  const renamed = await updateMailboxConnection(f.prisma, { ...f.target(f.clients, f.as(f.member)), label: ' Sales desk ' },
    { encryptionSecret: key, ...mail })
  assert.equal(renamed.label, 'Sales desk')
  assert.equal(mail.dialled.length, 0, 'a name is not a sign-in')
  assert.equal((await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: f.clientsChannel.id } })).label,
    'Sales desk', 'Clients shows the mailbox by its channel: one name, not two')
  const row = await f.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: f.clients.id } })
  assert.equal(row.ownershipRevision, 0, 'a rename fences nothing')
  assert.equal(await password(f.prisma, f.clients.id), 'stored-password')
})

dbTest('a new password is proved, sealed and brings a mailbox that needed signing in back', async (t) => {
  const f = await fixture(t)
  await f.prisma.mailboxConnection.update({ where: { id: f.personal.id }, data: {
    status: 'needs_reauthorization', statusReason: 'The password was not accepted.',
    eventClaimId: randomUUID(), eventLeaseUntil: new Date(Date.now() + 60_000),
  } })
  const mail = servers()
  const saved = await updateMailboxConnection(f.prisma,
    { ...f.target(f.personal, f.as(f.owner)), password: 'new-password' }, { encryptionSecret: key, ...mail })
  assert.deepEqual(mail.dialled.map(({ imapHost, imapPort, imapSecurity, smtpHost, smtpPort, smtpSecurity,
    password: tried, username, restricted }) => ({ imapHost, imapPort, imapSecurity, smtpHost, smtpPort,
    smtpSecurity, tried, username, restricted })), [{
    imapHost: 'imap.example.test', imapPort: 993, imapSecurity: 'tls', smtpHost: 'smtp.example.test',
    smtpPort: 465, smtpSecurity: 'tls', tried: 'new-password', username: f.personal.address, restricted: false,
  }], 'only the password changed, so each server is dialled exactly where it already answered')
  assert.equal(saved.status, 'active')
  assert.equal(saved.statusReason, null)
  assert.equal(await password(f.prisma, f.personal.id), 'new-password')
  const row = await f.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: f.personal.id } })
  assert.equal(row.ownershipRevision, 1, 'work captured against the old sign-in cannot finish against the new one')
  assert.equal(row.eventClaimId, null)
  assert.equal(row.eventLeaseUntil, null)
  assert.ok(row.lastVerifiedAt)
})

dbTest('a stored password is only ever sent to the hosts it was proved on', async (t) => {
  const f = await fixture(t)
  const mail = servers()
  const target = f.target(f.shared, f.as(f.admin, 'admin'))
  for (const moved of [{ imapHost: 'mail.elsewhere.test' }, { smtpHost: 'smtp.elsewhere.test', smtpPort: 587 }]) {
    await assert.rejects(updateMailboxConnection(f.prisma, { ...target, ...moved }, { encryptionSecret: key, ...mail }),
      { refusal: 'password_required' }, 'a server move needs the password typed with it')
  }
  assert.equal(mail.dialled.length, 0, 'the refusal comes before any dial: nothing was sent anywhere')
  // The same hosts, another port, transport or username: the stored password proves it where it already works.
  const saved = await updateMailboxConnection(f.prisma,
    { ...target, imapHost: 'IMAP.example.test', smtpPort: 587, smtpSecurity: 'starttls', username: 'support' },
    { encryptionSecret: key, ...mail })
  const [dial] = mail.dialled
  assert.equal(dial?.password, 'stored-password')
  assert.deepEqual([dial?.imapHost, dial?.imapPort, dial?.smtpHost, dial?.smtpPort, dial?.smtpSecurity, dial?.username],
    ['imap.example.test', 993, 'smtp.example.test', 587, 'starttls', 'support'])
  assert.deepEqual([saved.smtpPort, saved.smtpSecurity, saved.username], [587, 'starttls', 'support'])
  assert.equal(await password(f.prisma, f.shared.id), 'stored-password')
})

dbTest('a server moved to another host with its password is resolved afresh', async (t) => {
  const f = await fixture(t)
  const mail = servers()
  const saved = await updateMailboxConnection(f.prisma,
    { ...f.target(f.shared, f.as(f.admin, 'admin')), imapHost: 'mail.new.test', password: 'typed-password' },
    { encryptionSecret: key, ...mail })
  const [dial] = mail.dialled
  assert.equal(dial?.password, 'typed-password')
  assert.deepEqual([dial?.imapHost, dial?.imapPort, dial?.imapSecurity], ['mail.new.test', null, null],
    'the old port and transport belonged to the old server')
  assert.deepEqual([dial?.smtpHost, dial?.smtpPort, dial?.smtpSecurity], ['smtp.example.test', 465, 'tls'])
  assert.deepEqual([saved.imapHost, saved.imapPort], ['mail.new.test', 993], 'what answered is what is stored')
  assert.equal(await password(f.prisma, f.shared.id), 'typed-password')
})

dbTest('settings the mail server refuses change nothing', async (t) => {
  const f = await fixture(t)
  const mail = servers(new MailboxConnectionError('credential_rejected', 'The email address or password was not accepted.'))
  await assert.rejects(updateMailboxConnection(f.prisma,
    { ...f.target(f.personal, f.as(f.owner)), label: 'Renamed', password: 'wrong' },
    { encryptionSecret: key, ...mail }), { refusal: 'credential_rejected' })
  const row = await f.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: f.personal.id } })
  assert.equal(row.label, 'Work mail', 'the rename sent with a refused sign-in is not saved either')
  assert.equal(row.ownershipRevision, 0)
  assert.equal(await password(f.prisma, f.personal.id), 'stored-password')
})

dbTest('the shared edit blocks over-budget provider attempts and keeps renames available', async (t) => {
  const f = await fixture(t)
  const mail = servers()
  const checked: Array<[string, number, string]> = []
  const options: Parameters<typeof updateMailboxConnection>[2] = {
    encryptionSecret: key, ...mail,
    checkProofRate: async (bucket, rule, identity) => {
      checked.push([bucket, rule.max, identity])
      return { limited: bucket === 'mailbox.edit.proof.mailbox' }
    },
  }
  const target = f.target(f.personal, f.as(f.owner))
  await assert.rejects(updateMailboxConnection(f.prisma, { ...target, password: 'next' }, options),
    { refusal: 'rate_limited' })
  const renamed = await updateMailboxConnection(f.prisma, { ...target, label: 'Personal mail' }, options)
  assert.equal(renamed.label, 'Personal mail')
  assert.equal(mail.dialled.length, 0)
  assert.deepEqual(checked, [
    ['mailbox.edit.proof.person', 30, f.owner.id],
    ['mailbox.edit.proof.mailbox', 10, `${f.owner.id}:${f.personal.id}`],
  ])
})

dbTest('an address a member connected for Clients keeps its own-address, own-domain sign-in', async (t) => {
  const f = await fixture(t)
  const mail = servers()
  await updateMailboxConnection(f.prisma, { ...f.target(f.clients, f.as(f.member)), password: 'next' },
    { encryptionSecret: key, ...mail })
  assert.equal(mail.dialled[0]?.restricted, true, 'the edit is held to what its connect was')
})

// The Clients channel offers Edit by this function and the route saves by it: one rule, no second answer.
test('who may edit a mailbox, and what of its sign-in, is one rule', () => {
  const full = { canChangeServers: true, canChangeUsername: true }
  const personal = { clientsOnly: false, createdByUserId: 'owner', ownerUserId: 'owner' }
  const shared = { clientsOnly: false, createdByUserId: 'admin', ownerUserId: null }
  const clients = { clientsOnly: true, createdByUserId: 'member', ownerUserId: null }
  const viewer = (userId: string, admin = false, managesChannel: boolean | null = null) =>
    ({ admin, managesChannel, userId })
  assert.deepEqual(mailboxEditAuthority(personal, viewer('owner')), full)
  assert.equal(mailboxEditAuthority(personal, viewer('admin', true, true)), null, 'a private mailbox is its owner’s alone')
  assert.deepEqual(mailboxEditAuthority(shared, viewer('admin', true)), full)
  assert.equal(mailboxEditAuthority(shared, viewer('member')), null)
  assert.deepEqual(mailboxEditAuthority(shared, viewer('member', false, true)),
    { canChangeServers: false, canChangeUsername: false }, 'sharing proved this sign-in: its manager keeps it where it is')
  assert.deepEqual(mailboxEditAuthority(clients, viewer('member', false, true)),
    { canChangeServers: true, canChangeUsername: false }, 'a Clients address signs in as itself')
  assert.deepEqual(mailboxEditAuthority(clients, viewer('member')),
    { canChangeServers: true, canChangeUsername: false }, 'its connector, while it has no channel')
  assert.equal(mailboxEditAuthority(clients, viewer('admin', true, false)), null, 'an admin is not its manager')
  assert.equal(mailboxEditAuthority(clients, viewer('member', false, false)), null, 'a channel decides once it exists')
})

dbTest('sharing proved one sign-in: only an owner or admin moves a shared mailbox elsewhere', async (t) => {
  const f = await fixture(t)
  await f.channel(f.shared.id, f.shared.address, f.shared.label, false)
  const mail = servers()
  const manager = f.target(f.shared, f.as(f.member))
  for (const change of [
    { imapHost: 'mail.mine.test', password: 'typed' }, { smtpHost: 'smtp.mine.test', password: 'typed' },
    { username: 'somebody-else' }, { smtpPort: 587 }, { imapSecurity: 'starttls' as const },
  ]) {
    await assert.rejects(
      updateMailboxConnection(f.prisma, { ...manager, ...change }, { encryptionSecret: key, ...mail }),
      { refusal: 'not_permitted' }, 'managing the channel is not a way round the proof sharing took')
  }
  assert.equal(mail.dialled.length, 0, 'refused before any dial')
  // What was proved stays editable where it was proved: a name and a new password.
  await f.prisma.mailboxConnection.update({ where: { id: f.shared.id }, data: { authorizationOrigin: { by: 'admin' } } })
  const saved = await updateMailboxConnection(f.prisma,
    { ...manager, label: 'Support desk', password: 'next-password' }, { encryptionSecret: key, ...mail })
  assert.deepEqual([mail.dialled[0]?.imapHost, mail.dialled[0]?.smtpHost, mail.dialled[0]?.smtpPort,
    mail.dialled[0]?.username], ['imap.example.test', 'smtp.example.test', 465, f.shared.address])
  assert.equal(saved.label, 'Support desk')
  assert.equal(await password(f.prisma, f.shared.id), 'next-password')
  assert.deepEqual((await f.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: f.shared.id } }))
    .authorizationOrigin, { by: 'admin' },
  'the owner or admin the arrival watcher answers to is not replaced by a channel manager')
  // The form is told before it asks.
  const told = async (connection: { id: string }, actor: ReturnType<typeof f.as>) => {
    const record = await readEditableMailboxConnection(f.prisma, f.target(connection, actor))
    return [record.canChangeServers, record.canChangeUsername]
  }
  assert.deepEqual(await told(f.shared, f.as(f.member)), [false, false])
  assert.deepEqual(await told(f.shared, f.as(f.admin, 'admin')), [true, true])
  assert.deepEqual(await told(f.personal, f.as(f.owner)), [true, true])
  assert.deepEqual(await told(f.clients, f.as(f.member)), [true, false])
  const read = await readEditableMailboxConnection(f.prisma, f.target(f.shared, f.as(f.member)))
  assert.equal('agentIds' in read, false, 'a channel manager is not told who else may use the mailbox')
  assert.equal(read.clientsOnly, false)
  await assert.rejects(updateMailboxConnection(f.prisma,
    { ...f.target(f.clients, f.as(f.member)), username: 'somebody-else' }, { encryptionSecret: key, ...mail }),
  { refusal: 'not_permitted' }, 'a Clients address signs in as itself')
})

dbTest('a manager grant taken away while an edit is proved does not save it', async (t) => {
  const f = await fixture(t)
  const channel = await f.channel(f.shared.id, f.shared.address, f.shared.label, false)
  const resolveSignIn: typeof resolveMailboxSignIn = async (input) => {
    await f.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: channel.id, userId: f.member.id } })
    return servers().resolveSignIn(input)
  }
  await assert.rejects(updateMailboxConnection(f.prisma,
    { ...f.target(f.shared, f.as(f.member)), password: 'too-late' }, { encryptionSecret: key, resolveSignIn }),
  { refusal: 'connection_not_found' })
  assert.equal(await password(f.prisma, f.shared.id), 'stored-password')
})

// Two edits overlap: the second moves the mailbox and rotates its password between
// the first one's read of the servers and its read of the stored password.
dbTest('a password stored by a concurrent move is never dialled on the old servers', async (t) => {
  const f = await fixture(t)
  const mail = servers()
  const admin = f.target(f.shared, f.as(f.admin, 'admin'))
  const real = f.prisma.mailboxConnection
  let moved = false
  const racing = new Proxy(f.prisma, { get: (client, property, receiver) => property !== 'mailboxConnection'
    ? Reflect.get(client, property, receiver)
    : new Proxy(real, { get: (model, name, self) => name !== 'findUnique' ? Reflect.get(model, name, self)
      : async (args: { select?: Record<string, unknown> }) => {
        if (!moved && args?.select && 'credentialSecretCiphertext' in args.select) {
          moved = true
          await updateMailboxConnection(f.prisma, { ...admin, imapHost: 'mail.moved.test', password: 'moved-password' },
            { encryptionSecret: key, ...servers() })
        }
        return real.findUnique(args as never)
      } }) })
  await assert.rejects(updateMailboxConnection(racing as PrismaClient, { ...admin, smtpPort: 587 },
    { encryptionSecret: key, ...mail }), { refusal: 'connection_not_found' })
  assert.equal(mail.dialled.length, 0, 'the first edit read the new password and must not use it anywhere')
})

dbTest('a mailbox whose stored password is gone asks for it, and says so in its own code', async (t) => {
  const f = await fixture(t)
  await f.prisma.mailboxConnection.update({
    where: { id: f.personal.id },
    data: { credentialSecretCiphertext: null, credentialKeyVersion: null },
  })
  const mail = servers()
  await assert.rejects(updateMailboxConnection(f.prisma, { ...f.target(f.personal, f.as(f.owner)), smtpPort: 587 },
    { encryptionSecret: key, ...mail }), { refusal: 'password_required' })
  assert.equal(mail.dialled.length, 0)
})

dbTest('only the people who manage a mailbox may open or save its edit', async (t) => {
  const f = await fixture(t)
  const allowed = (connection: { id: string }, actor: ReturnType<typeof f.as>) =>
    loadEditableMailboxConnection(f.prisma, f.target(connection, actor)).then(() => true, (error: unknown) => {
      assert.ok(error instanceof MailboxConnectionError)
      return error.refusal
    })
  // A person's own mailbox: nobody else, whatever their role.
  assert.equal(await allowed(f.personal, f.as(f.owner)), true)
  assert.equal(await allowed(f.personal, f.as(f.admin, 'admin')), 'connection_not_found')
  assert.equal(await allowed(f.personal, f.as(f.admin, 'owner')), 'connection_not_found')
  // A team's shared mailbox: an owner or admin in that team, or its channel's manager.
  assert.equal(await allowed(f.shared, f.as(f.admin, 'admin')), true)
  assert.equal(await allowed(f.shared, f.as(f.member)), 'not_permitted')
  assert.equal(await allowed(f.shared, { ...f.as(f.admin, 'admin'), teamId: randomUUID() }), 'connection_not_found')
  await f.channel(f.shared.id, f.shared.address, f.shared.label, false)
  assert.equal(await allowed(f.shared, f.as(f.member)), true, 'the member who shared it manages its channel')
  // A Clients-only address: its channel's manager and no one else, an admin included.
  assert.equal(await allowed(f.clients, f.as(f.member)), true)
  assert.equal(await allowed(f.clients, f.as(f.admin, 'admin')), 'connection_not_found')
  assert.equal(await allowed(f.clients, f.as(f.outsider)), 'connection_not_found')
  await f.prisma.teamMember.delete({ where: { teamId_userId: { teamId: f.team.id, userId: f.member.id } } })
  assert.equal(await allowed(f.clients, f.as(f.member)), 'connection_not_found', 'a grant outlives nobody’s membership')
  // The read the form opens on is the same question, and never carries a credential.
  const record = await readEditableMailboxConnection(f.prisma, f.target(f.personal, f.as(f.owner)))
  assert.equal(record.address, f.personal.address)
  assert.equal(JSON.stringify(record).includes('stored-password'), false)
  await assert.rejects(readEditableMailboxConnection(f.prisma, f.target(f.personal, f.as(f.member))),
    { refusal: 'connection_not_found' })
})

dbTest('a disconnected Clients address and a mailbox handed over mid-edit are not edited', async (t) => {
  const f = await fixture(t)
  await f.prisma.mailboxConnection.update({ where: { id: f.clients.id }, data: { status: 'disabled' } })
  await assert.rejects(updateMailboxConnection(f.prisma, { ...f.target(f.clients, f.as(f.member)), label: 'Again' },
    { encryptionSecret: key }), { refusal: 'connection_not_found' })
  // The proof takes time on the wire; ownership can change underneath it.
  const resolveSignIn: typeof resolveMailboxSignIn = async (input) => {
    await f.prisma.mailboxConnection.update({ where: { id: f.personal.id },
      data: { ownerUserId: f.member.id, ownershipRevision: { increment: 1 } } })
    return servers().resolveSignIn(input)
  }
  await assert.rejects(updateMailboxConnection(f.prisma,
    { ...f.target(f.personal, f.as(f.owner)), password: 'mine-no-longer' }, { encryptionSecret: key, resolveSignIn }),
  { refusal: 'connection_not_found' })
  assert.equal(await password(f.prisma, f.personal.id), 'stored-password', 'the new owner’s mailbox keeps its credential')
})

// An address a member connected for Clients before Personal existed is theirs, and was never their
// private mailbox: they take it as one from what is stored, and the team's channel is not touched.
dbTest('a member takes their Clients-only address as their private mailbox without typing its password', async (t) => {
  const f = await fixture(t)
  const assistant = await f.prisma.agent.create({ data: {
    agentKind: 'personal_assistant', delegationMode: 'act_as_requesting_user', name: 'Personal Assistant',
    organizationId: f.organization.id, systemManaged: true, surfacePolicy: 'dm_only', visibility: 'team',
  } })
  const offer = (userId: string) => adoptableClientsMailbox(f.prisma, {
    address: f.clients.address, organizationId: f.organization.id, teamId: f.team.id, userId })
  assert.deepEqual(await offer(f.member.id), { id: f.clients.id }, 'discovery offers it to the member who connected it')
  assert.equal(await offer(f.admin.id), null, 'and to nobody else, an admin included')

  const adopted = await adoptClientsMailboxAsPrivate(f.prisma, f.target(f.clients, f.as(f.member)))
  assert.notEqual(adopted.id, f.clients.id, 'a mailbox of their own, beside the team’s')
  assert.deepEqual([adopted.scope, adopted.ownerUserId, adopted.teamId, adopted.address, adopted.imapHost],
    ['user', f.member.id, null, f.clients.address, 'imap.example.test'])
  assert.equal(await password(f.prisma, adopted.id), 'stored-password', 'the same password, sealed again nowhere new')
  assert.deepEqual(adopted.agentIds, [assistant.id], 'its owner’s assistant starts allowed, as on any private connect')

  const source = await f.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: f.clients.id } })
  assert.deepEqual([source.clientsOnly, source.teamId, source.ownerUserId, source.status, source.ownershipRevision],
    [true, f.team.id, null, 'active', 0], 'the Clients address is exactly as it was')
  assert.equal(await password(f.prisma, f.clients.id), 'stored-password')
  assert.equal((await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: f.clientsChannel.id } }))
    .mailboxConnectionId, f.clients.id, 'and so is its channel')

  await assert.rejects(adoptClientsMailboxAsPrivate(f.prisma, f.target(f.clients, f.as(f.member))),
    { refusal: 'address_taken' }, 'once is enough')
  for (const [connection, actor] of [
    [f.clients, f.as(f.admin, 'admin')], [f.clients, f.as(f.outsider)],
    [f.shared, f.as(f.admin, 'admin')], [f.personal, f.as(f.owner)],
  ] as const) {
    await assert.rejects(adoptClientsMailboxAsPrivate(f.prisma, f.target(connection, actor)),
      { refusal: 'connection_not_found' }, 'only a Clients-only address, and only its own member')
  }
})

dbTest('a Clients-only address is not taken by a member who no longer manages its channel or left the team', async (t) => {
  const f = await fixture(t)
  await f.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: f.clientsChannel.id, userId: f.member.id } })
  await assert.rejects(adoptClientsMailboxAsPrivate(f.prisma, f.target(f.clients, f.as(f.member))),
    { refusal: 'connection_not_found' })
  assert.equal(await adoptableClientsMailbox(f.prisma, { address: f.clients.address,
    organizationId: f.organization.id, teamId: f.team.id, userId: f.member.id }), null)
  await f.prisma.commsEndpointGrant.create({ data: { endpointId: f.clientsChannel.id, userId: f.member.id,
    role: 'manager', grantedByUserId: f.member.id } })
  await f.prisma.teamMember.delete({ where: { teamId_userId: { teamId: f.team.id, userId: f.member.id } } })
  await assert.rejects(adoptClientsMailboxAsPrivate(f.prisma, f.target(f.clients, f.as(f.member))),
    { refusal: 'connection_not_found' })
  assert.equal(await f.prisma.mailboxConnection.count({ where: { ownerUserId: f.member.id } }), 0)
})
