import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import { type AuthorizedActionContext } from '@nessie/schemas'
import { loadConfig, resolveEncryptionKeyRing } from '@nessie/config'

import { sendApiError } from '../src/lib/api.js'
import { registerAccessCheckRoutes } from '../src/routes/access-check.js'
import { accountViewer, type AccountRouteDeps } from '../src/routes/accounts.js'
import { runAccessCheck } from '../src/services/accounts/access-check/access-check.js'
import { registerAccountRoutes } from '../src/routes/accounts.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'

type AccountsHarnessDeps = AccountRouteDeps & Pick<RouteDeps,
  | 'encryptionKeyRing'
  | 'isTriggerAccessibleToActor'
  | 'resolveAgentTriggerHolder'
>

/**
 * A real database for the accounts routes: one organisation with an owner,
 * an admin and two members, a team the first member is in, two agents the
 * member owns and one another member owns privately, and one account in each
 * store — plus a second organisation whose team must never be readable from
 * the first. `as` switches the signed-in person between requests; roles are
 * read from the seat each person holds, as `requireActorContext` re-reads the
 * live membership.
 */

export type Person = 'owner' | 'admin' | 'member' | 'other'

export type AccountsHarness = {
  app: FastifyInstance
  as: (person: Person) => void
  published: string[]
  ids: {
    agentPrivate: string
    agentShared: string
    agentOthers: string
    browserOrganisation: string
    browserTeam: string
    channel: string
    comms: string
    commsOthers: string
    foreignTeam: string
    mailboxPersonal: string
    mailboxOtherTeam: string
    mailboxShared: string
    organizationId: string
    plan: string
    team: string
    tickets: string
    users: Record<Person, string>
  }
  close: () => Promise<void>
}

const GMAIL_READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'

export const createAccountsHarness = async (prisma: PrismaClient,
  registerExtras?: (app: FastifyInstance, deps: AccountsHarnessDeps) => void,
): Promise<AccountsHarness> => {
  const suffix = randomUUID()
  const people: Person[] = ['owner', 'admin', 'member', 'other']
  const created = await Promise.all(people.map((person) => prisma.user.create({
    data: { displayName: `${person} ${suffix.slice(0, 6)}`, email: `accounts-${person}-${suffix}@example.test` },
  })))
  const users = Object.fromEntries(
    people.map((person, index) => [person, created[index]!.id]),
  ) as Record<Person, string>
  const roleOf: Record<Person, string> = { admin: 'admin', member: 'member', other: 'member', owner: 'owner' }

  const organization = await prisma.organization.create({ data: { name: `accounts-${suffix}` } })
  await prisma.organizationPrincipal.createMany({ data: people.map((person) => ({
    organizationId: organization.id,
    userId: users[person],
  })) })
  await prisma.organizationMember.createMany({
    data: people.map((person) => ({
      organizationId: organization.id,
      role: roleOf[person] as 'owner' | 'admin' | 'member',
      userId: users[person],
    })),
  })
  const project = await prisma.project.create({ data: { name: `accounts-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `Support ${suffix.slice(0, 6)}`, projectId: project.id } })
  const otherTeamProject = await prisma.project.create({
    data: { name: `other-team-${suffix}`, organizationId: organization.id },
  })
  const otherTeam = await prisma.team.create({ data: { name: `Other ${suffix.slice(0, 6)}`, projectId: otherTeamProject.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: users.member } })
  // A public conversation nobody has put an agent in.
  const channel = await prisma.channel.create({
    data: {
      label: 'general',
      slug: `general-${suffix.slice(0, 8)}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
      visibility: 'public',
    },
  })

  const foreignOrganization = await prisma.organization.create({ data: { name: `accounts-foreign-${suffix}` } })
  const foreignProject = await prisma.project.create({
    data: { name: `accounts-foreign-${suffix}`, organizationId: foreignOrganization.id },
  })
  const foreignTeam = await prisma.team.create({ data: { name: 'Foreign', projectId: foreignProject.id } })

  const plan = await prisma.modelSubscription.create({
    data: {
      accountLabel: 'member@kimi.test',
      organizationId: organization.id,
      provider: 'kimi',
      providerAccountId: `kimi-${suffix}`,
      userId: users.member,
    },
  })
  const [agentShared, agentPrivate, agentOthers] = await Promise.all([
    prisma.agent.create({
      data: {
        name: 'Scout',
        organizationId: organization.id,
        teamId: team.id,
        ownerUserId: users.member,
        toolPolicy: { mailbox_read: true },
        visibility: 'team',
      },
    }),
    prisma.agent.create({
      data: {
        modelSubscriptionId: plan.id,
        model: 'kimi-for-coding',
        name: 'Diary',
        organizationId: organization.id,
        teamId: team.id,
        ownerUserId: users.member,
        provider: 'subscription/kimi',
        visibility: 'private',
      },
    }),
    prisma.agent.create({
      data: {
        name: 'Secret', organizationId: organization.id, ownerUserId: users.other, teamId: team.id, visibility: 'private',
      },
    }),
  ])

  await prisma.modelSubscriptionAgentGrant.create({ data: {
    organizationId: organization.id, agentId: agentPrivate.id, subscriptionId: plan.id,
    supplierUserId: users.member, model: 'kimi-for-coding', provider: 'subscription/kimi',
    version: agentPrivate.modelFundingVersion,
  } })

  const [comms, commsOthers] = await Promise.all([
    prisma.commsConnection.create({
      data: {
        externalTenantId: 'example.test',
        externalUserId: 'member@example.test',
        grantedScopes: [GMAIL_READ_SCOPE],
        organizationId: organization.id,
        teamId: team.id,
        ownerUserId: users.member,
        provider: 'google',
      },
    }),
    prisma.commsConnection.create({
      data: {
        externalTenantId: 'example.test',
        externalUserId: 'other@example.test',
        organizationId: organization.id,
        teamId: team.id,
        ownerUserId: users.other,
        provider: 'google',
      },
    }),
  ])

  const mailbox = {
    imapHost: 'imap.example.test',
    imapPort: 993,
    organizationId: organization.id,
    smtpHost: 'smtp.example.test',
    smtpPort: 587,
  }
  const [mailboxPersonal, mailboxShared, mailboxOtherTeam] = await Promise.all([
    prisma.mailboxConnection.create({
      data: {
        ...mailbox,
        address: 'member@example.test',
        createdByUserId: users.member,
        label: 'My mail',
        ownerUserId: users.member,
        username: 'member@example.test',
      },
    }),
    prisma.mailboxConnection.create({
      data: {
        ...mailbox,
        address: 'other-team@example.test',
        createdByUserId: users.member,
        label: 'Other team mail',
        ownerUserId: users.member,
        teamId: otherTeam.id,
        username: 'member@example.test',
      },
    }),
    prisma.mailboxConnection.create({
      data: {
        ...mailbox,
        address: 'support@example.test',
        createdByUserId: users.admin,
        label: 'Support',
        status: 'needs_reauthorization',
        teamId: team.id,
        username: 'support@example.test',
      },
    }),
  ])
  await prisma.mailboxConnectionAgentAccess.create({
    data: {
      agentId: agentShared.id,
      connectionId: mailboxShared.id,
      grantedByUserId: users.admin,
      organizationId: organization.id,
    },
  })

  const tickets = await prisma.boardSourceConnection.create({
    data: {
      externalAccountId: 'member@jira.test',
      externalTenantId: 'acme.atlassian.net',
      organizationId: organization.id,
      ownerUserId: users.member,
      provider: 'jira',
      status: 'needs_reauthorization',
    },
  })

  const [browserTeam, browserOrganisation] = await Promise.all([
    prisma.cloudBrowserConnection.create({
      data: {
        apiKeyRef: `secret_browserbase_${suffix}`,
        createdByUserId: users.owner,
        organizationId: organization.id,
        scope: 'team',
        teamId: team.id,
      },
    }),
    prisma.cloudBrowserConnection.create({
      data: {
        apiKeyRef: `secret_browserbase_org_${suffix}`,
        createdByUserId: users.owner,
        healthReason: 'auth_failed',
        organizationId: organization.id,
        scope: 'organization',
        status: 'needs_attention',
      },
    }),
  ])

  let current: Person = 'member'
  const actor = (): AuthorizedActionContext => ({
    actionContext: { requestId: randomUUID() },
    actor: { actorId: users[current], actorType: 'user', roles: [roleOf[current]] },
    tenant: { organizationId: organization.id, teamId: team.id },
  }) as unknown as AuthorizedActionContext

  const published: string[] = []
  const config = loadConfig()
  const requestHelpers = createRequestHelpers(prisma)

  const deps = {
    allowedCorsOrigins: [],
    config: { mode: config.mode },
    encryptionKeyRing: resolveEncryptionKeyRing(config, config.auth.secret),
    isJsonContentType: (request: FastifyRequest) =>
      request.headers['content-type']?.toLowerCase().startsWith('application/json') ?? false,
    isTriggerAccessibleToActor: requestHelpers.isTriggerAccessibleToActor,
    listAccessibleProjectIds: requestHelpers.listAccessibleProjectIds,
    parseHeaderValue: (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value,
    prisma,
    realtimeHub: {
      publishWs: async (_scopes, input) => {
        published.push(input.event)
        return input
      },
    },
    resolveAgentTriggerHolder: (context: AuthorizedActionContext, agentId: string) =>
      requestHelpers.resolveAgentTriggerHolder(context, agentId),
    requireActorContext: () => actor(),

    requireOrgAdmin: (context: AuthorizedActionContext, reply: Parameters<typeof sendApiError>[0]) => {
      if ((context.actor.roles ?? []).some((role) => role === 'owner' || role === 'admin')) return true
      sendApiError(reply, 403, 'FORBIDDEN', 'Owner or admin access required')
      return false
    },
    requireUserActor: () => true,
  } satisfies AccountsHarnessDeps

  const app = Fastify()
  registerAccountRoutes(app, deps)
  registerExtras?.(app, deps)
  // These suites exercise diagnostic behaviour after platform authorization;
  // the distinct live-UOA gate is pinned by access-check-authorization.test.ts.
  registerAccessCheckRoutes(app, {
    checkAccess: (actor, input) => runAccessCheck(prisma, accountViewer(actor), actor, input),
    requireActorContext: deps.requireActorContext,
    requireUserActor: deps.requireUserActor,
  }, async () => true)
  await app.ready()

  return {
    app,
    as: (person) => { current = person },
    close: async () => {
      await app.close()
      await prisma.organization.deleteMany({ where: { id: { in: [organization.id, foreignOrganization.id] } } })
      await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } })
    },
    ids: {
      agentOthers: agentOthers.id,
      agentPrivate: agentPrivate.id,
      agentShared: agentShared.id,
      browserOrganisation: browserOrganisation.id,
      browserTeam: browserTeam.id,
      channel: channel.id,
      comms: comms.id,
      commsOthers: commsOthers.id,
      foreignTeam: foreignTeam.id,
      mailboxPersonal: mailboxPersonal.id,
      mailboxOtherTeam: mailboxOtherTeam.id,
      mailboxShared: mailboxShared.id,
      organizationId: organization.id,
      plan: plan.id,
      team: team.id,
      tickets: tickets.id,
      users,
    },
    published,
  }
}
