import { Prisma, type PrismaClient, type Agent, type AgentMailbox, type MailboxSignatureSetting } from '@prisma/client'
import { decodePrismaJsonRow } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

/** The exact selected-team/principal row and its signature; authority remains a separate canonical verdict. */
type MailboxRow = { mailbox: unknown; signature: unknown;
  principal: { uoaSub: string | null } | null; assignment: { collision: number } | null }

export const agentPageMailboxRead = (actor: AuthorizedActionContext, agent: Agent) => {
  const principal = agent.agentKind === 'personal_assistant' || agent.executionMode === 'external_mcp'
    ? actor.actor.actorId : agent.visibility === 'private' ? agent.ownerUserId : null
  const query = Prisma.sql`
    WITH selected_mailbox AS MATERIALIZED (SELECT m.* FROM agent_mailboxes m
      WHERE m.agent_id = ${agent.id}::uuid AND m.organization_id = ${actor.tenant.organizationId}::uuid
        AND m.team_id = ${actor.tenant.teamId ?? null}::uuid
        AND m.principal_user_id IS NOT DISTINCT FROM ${principal}::uuid
        AND m.retired_at IS NULL AND m.deleted_at IS NULL LIMIT 1)
    SELECT (SELECT to_jsonb(m) FROM selected_mailbox m) AS mailbox,
      (SELECT to_jsonb(s) FROM mailbox_signature_settings s WHERE s.mailbox_kind = 'agent'
        AND s.mailbox_id = (SELECT m.id FROM selected_mailbox m)) AS signature,
      (SELECT jsonb_build_object('uoaSub', u.uoa_sub) FROM users u WHERE u.id = ${principal}::uuid) AS principal,
      (SELECT jsonb_build_object('collision', a.collision) FROM personal_assistant_mail_assignments a
        WHERE a.organization_id = ${actor.tenant.organizationId}::uuid
          AND a.principal_ref = ${actor.actionContext.uoaIdentity?.subject ?? null}) AS assignment
  `
  const project = (row: MailboxRow) => {
    return { mailbox: decodePrismaJsonRow<AgentMailbox>('AgentMailbox', row.mailbox),
      signature: decodePrismaJsonRow<MailboxSignatureSetting>('MailboxSignatureSetting', row.signature),
      display: { agent: { agentKind: agent.agentKind, name: agent.name },
        principal: row.principal, assignment: row.assignment } }
  }
  return { query, project }
}

export const readAgentPageMailboxFacts = async (prisma: PrismaClient, actor: AuthorizedActionContext, agent: Agent) => {
  const read = agentPageMailboxRead(actor, agent)
  return read.project((await prisma.$queryRaw<MailboxRow[]>(read.query))[0]!)
}

export type AgentPageMailboxFacts = Awaited<ReturnType<typeof readAgentPageMailboxFacts>>
