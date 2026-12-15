import { PrismaClient } from '@prisma/client'

import { call } from '../navigation/lib/seed.mjs'

/**
 * One account in each store the accounts read model projects, for the signed-
 * in owner and the seeded team: a Google account and a Slack one that stopped,
 * a personal mailbox and a team's shared one that stopped (with an agent
 * allowed on it), a ticket tool account, an AI plan out of quota, and the
 * team's and the company's cloud browser accounts. Rows the real flows cannot
 * make without a provider on the wire are written directly; the agent is made
 * through the product's own route. Everything is removed again by `cleanup`.
 */
export const seedAccounts = async (seed, { includeRecipient = false } = {}) => {
  const suffix = Date.now().toString(36)
  const me = await call('/api/auth/me', { token: seed.token })
  const userId = me.user.id
  const organizationId = me.context.organizationId
  const teamId = seed.team.id
  const agent = await call('/api/v1/agents', {
    body: { name: `Inbox Helper ${suffix}`, systemPrompt: 'Answers from the shared inbox.' },
    method: 'POST',
    token: seed.token,
  })

  const prisma = new PrismaClient()
  let recipient
  const created = { browsers: [], comms: [], mailboxes: [], plans: [], tickets: [] }
  const mailbox = {
    imapHost: 'imap.example.test',
    imapPort: 993,
    organizationId,
    smtpHost: 'smtp.example.test',
    smtpPort: 587,
  }
  try {
    if (includeRecipient) {
      const org = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId } })
      if (org.externalOrgId) throw new Error('Account fixtures require an unbound test organisation.')
      recipient = await prisma.user.create({ data: { displayName: `Mailbox recipient ${suffix}`,
        email: `mailbox-recipient-${suffix}@example.test`, organizationMembers: { create: { organizationId, role: 'member' } },
        teamMembers: { create: { teamId } } } })
    }
    const google = await prisma.commsConnection.create({
      data: {
        providerAccountId: `google-account-${suffix}`,
        externalTenantId: 'example.com',
        externalUserId: `alex+${suffix}@example.com`,
        grantedScopes: [
          'https://www.googleapis.com/auth/gmail.readonly',
          'https://www.googleapis.com/auth/meetings.space.created',
        ],
        initialSyncCompletedAt: new Date(),
        lastSuccessfulSyncAt: new Date(),
        organizationId,
        teamId,
        ownerUserId: userId,
        provider: 'google',
      },
    })
    const slack = await prisma.commsConnection.create({
      data: {
        externalTenantId: 'T0ACME',
        externalUserId: `U0ALEX${suffix.toUpperCase()}`,
        organizationId,
        teamId,
        ownerUserId: userId,
        provider: 'slack',
        status: 'needs_reauthorization',
      },
    })
    created.comms.push(google.id, slack.id)
    const personal = await prisma.mailboxConnection.create({
      data: {
        ...mailbox,
        address: `alex+${suffix}@fastmail.test`,
        createdByUserId: userId,
        label: 'Personal mail',
        ownerUserId: userId,
        username: `alex+${suffix}@fastmail.test`,
      },
    })
    const shared = await prisma.mailboxConnection.create({
      data: {
        ...mailbox,
        address: `support+${suffix}@acme.test`,
        createdByUserId: userId,
        label: 'Support',
        status: 'needs_reauthorization',
        teamId,
        username: `support+${suffix}@acme.test`,
      },
    })
    created.mailboxes.push(personal.id, shared.id)
    await prisma.mailboxConnectionAgentAccess.create({
      data: { agentId: agent.id, connectionId: shared.id, grantedByUserId: userId, organizationId },
    })
    const jira = await prisma.boardSourceConnection.create({
      data: {
        externalAccountId: `alex+${suffix}@acme.test`,
        externalTenantId: 'acme.atlassian.net',
        organizationId,
        ownerUserId: userId,
        provider: 'jira',
      },
    })
    created.tickets.push(jira.id)
    const plan = await prisma.modelSubscription.create({
      data: {
        accountLabel: `alex+${suffix}@kimi.test`,
        healthReason: 'quota_exhausted',
        organizationId,
        provider: 'kimi',
        providerAccountId: `kimi-${suffix}`,
        userId,
      },
    })
    created.plans.push(plan.id)
    // One row per team and one per organisation are allowed; a rerun reuses
    // whatever is already there, and only what this run made is removed.
    const browserFor = async (where, data) => {
      const existing = await prisma.cloudBrowserConnection.findFirst({ where })
      if (existing) return existing
      const row = await prisma.cloudBrowserConnection.create({ data })
      created.browsers.push(row.id)
      return row
    }
    const teamBrowser = await browserFor({ scope: 'team', teamId }, {
      apiKeyRef: `secret_browserbase_team_${suffix}`,
      createdByUserId: userId,
      organizationId,
      scope: 'team',
      teamId,
    })
    const companyBrowser = await browserFor({ organizationId, scope: 'organization' }, {
      apiKeyRef: `secret_browserbase_org_${suffix}`,
      createdByUserId: userId,
      healthReason: 'auth_failed',
      organizationId,
      scope: 'organization',
      status: 'needs_attention',
    })
    return {
      agent,
      recipient,
      cleanup: async () => {
        await prisma.mailboxConnectionAgentAccess.deleteMany({ where: { connectionId: { in: created.mailboxes } } })
        await prisma.mailboxConnection.deleteMany({ where: { id: { in: created.mailboxes } } })
        await prisma.commsConnection.deleteMany({ where: { id: { in: created.comms } } })
        await prisma.boardSourceConnection.deleteMany({ where: { id: { in: created.tickets } } })
        await prisma.modelSubscription.deleteMany({ where: { id: { in: created.plans } } })
        await prisma.cloudBrowserConnection.deleteMany({ where: { id: { in: created.browsers } } })
        if (recipient) await prisma.user.delete({ where: { id: recipient.id } })
        await prisma.$disconnect()
        // Made through the product's route, so removed through it too.
        await call(`/api/v1/agents/${agent.id}?deleteDocuments=true`, { method: 'DELETE', token: seed.token })
      },
      ids: {
        companyBrowser: companyBrowser.id,
        google: google.id,
        jira: jira.id,
        personal: personal.id,
        plan: plan.id,
        shared: shared.id,
        slack: slack.id,
        teamBrowser: teamBrowser.id,
      },
      labels: {
        google: google.externalUserId,
        jira: jira.externalAccountId,
        personal: personal.address,
        plan: plan.accountLabel,
        shared: shared.address,
      },
      teamId,
    }
  } catch (error) {
    if (recipient) await prisma.user.delete({ where: { id: recipient.id } })
    await prisma.$disconnect()
    await call(`/api/v1/agents/${agent.id}?deleteDocuments=true`, { method: 'DELETE', token: seed.token }).catch(() => undefined)
    throw error
  }
}
