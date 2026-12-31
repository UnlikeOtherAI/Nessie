import { z } from 'zod'

import { FOLDER_SYNC_AUDIT_ACTIONS } from '@nessie/executor-protocol/executor-folder-sync'

export const AuditActionSchema = z.enum([
  'finance.draft.created', 'finance.draft.saved', 'finance.draft.deleted',
  /** What a paired program asked and was answered through the MCP server, as hashes. */
  'finance.paired.read', 'finance.paired.saved',
  'kb.page.ticket_linked',
  'kb.page.ticket_unlinked',
  'site_agent.procedure_published',
  'comms.crm.record_created', 'comms.crm.record_updated',
  'comms.crm.record_deleted', 'comms.crm.record_restored', 'comms.crm.records_bulk_upserted',
  'comms.crm.field_defined',
  'comms.crm.field_updated', 'comms.crm.field_archived',
  'comms.crm.object_defined', 'comms.crm.model_installed', 'comms.crm.model_mapped',
  'comms.crm.relation_updated',
  'comms.customer_import.staged',
  'comms.customer_import.confirmed',
  'comms.customer_import.page_executed',
  'comms.customer_import.cancelled',
  'comms.contact_list.created',
  'comms.contact_list.renamed',
  'comms.contact_list.deleted',
  'comms.contact_list.members_added',
  'comms.contact_list.members_removed',
  'comms.translation.settings_updated',
  'comms.translation.contact_policy_updated',
  // A message to a customer that a paired program sent as a person. The
  // message itself is authored as that person; this entry carries the
  // program's credential (docs/standards/paired-agents.md).
  'comms.customer_message.sent',
  'comms.customer_message.scheduled',
  // Clients › Newsletter. A draft's email is written many times a minute and
  // is not recorded; what a team decided, sent or took off its skip list is.
  'comms.newsletter.campaign_created',
  'comms.newsletter.campaign_updated',
  'comms.newsletter.campaign_deleted',
  'comms.newsletter.campaign_sent',
  'comms.newsletter.campaign_scheduled',
  'comms.newsletter.campaign_unscheduled',
  'comms.newsletter.test_sent',
  'comms.newsletter.template_saved',
  'comms.newsletter.template_deleted',
  'comms.newsletter.settings_updated',
  'comms.newsletter.suppression_removed',
  // Clients › Outreach: what a person set up, sent, stopped or resumed. Never the message's words.
  'comms.outreach.batch_created',
  'comms.outreach.batch_updated',
  'comms.outreach.batch_sent',
  'comms.outreach.batch_scheduled',
  'comms.outreach.batch_cancelled',
  'comms.outreach.batch_resumed',
  'comms.outreach.template_created',
  'comms.outreach.template_updated',
  'comms.outreach.variant_saved',
  'comms.outreach.settings_updated',
  // Signup forms: what the team set up, and a signup a member of the team took
  // out. Never what anybody typed.
  'comms.newsletter.form_created',
  'comms.newsletter.form_updated',
  'comms.newsletter.form_deleted',
  'comms.newsletter.signup_deleted',
  // Contact forms: what the team set up, and a submission a member of the team
  // took out. Never what anybody wrote.
  'comms.contact_form.created',
  'comms.contact_form.updated',
  'comms.contact_form.deleted',
  'comms.contact_form.submission_deleted',
  // A colleague recorded a person's marketing consent in the CRM: the state, never the reason's words.
  'comms.newsletter.consent_updated',
  'app.connected',
  'app.capabilities_refreshed',
  'app.disconnected',
  // A DeepWater research an owner or admin cancelled, or one cancelled here
  // without Ledger (Water plan amendments N8.5, N9.6), with what happened:
  // `success` once it is cancelled, `denied` when Ledger refused, `error` when
  // it could not be asked. A cancel sent through Ledger is first recorded as
  // `cancel_requested` when Nessie accepts it, and as `cancelled` only once the
  // worker has Ledger's answer. The run is named by id; never its topic.
  'integration.research.cancel_requested',
  'integration.research.cancelled',
  // DeepCRM's agent tools for a team (docs/plans/2026-09-28-deepcrm-agent-tools):
  // turned on or off by the team's Clients CRM choice, and re-projected from
  // DeepCRM's `tools/list`, with counts and tool names — never a schema.
  'integration.hubspot_sync.changed',
  'integration.hubspot_sync.run',
  'integration.hubspot_sync.reviewed',
  'integration.hubspot_sync.applied',
  'integration.deepcrm.enabled',
  'integration.deepcrm.disabled',
  'integration.deepcrm.tools_synced',
  // An owner took a copy of the trail (Admin › Security › Export). The export
  // is a read, but a read of everything, so the trail says who took it and
  // with which filters.
  'audit.exported',
  'auth.bootstrap',
  'auth.login',
  'auth.logout',
  'auth.login_failed',
  'auth.rate_limit.lockout',
  'user.created',
  'user.updated',
  'user.deleted',
  'user.role_changed',
  'organization.updated',
  'organization.ownership_transferred',

  // Automatic team access after sign-in, by DNS-verified email domain
  // (docs/plans/2026-09-04-automatic-team-membership-by-verified-domain.md).
  // The challenge is never carried in the metadata of any of these.
  'organization.automatic_membership.domain_created',
  'organization.automatic_membership.dns_checked',
  'organization.automatic_membership.domain_verified',
  'organization.automatic_membership.domain_activated',
  'organization.automatic_membership.domain_suspended',
  'organization.automatic_membership.domain_revoked',
  'organization.automatic_membership.challenge_rotated',
  'organization.automatic_membership.rule_changed',
  'organization.automatic_membership.rule_reauthorized',
  'organization.automatic_membership.rule_needs_reauthorization',
  'organization.automatic_membership.grant_issued',
  'organization.automatic_membership.provisioning_toggled',
  'organization.automatic_membership.reconcile_started',
  'organization.automatic_membership.reconcile_finished',
  'organization.automatic_membership.reconcile_cancelled',
  // A membership invitation, whether it admits someone into the organisation
  // roster directly or through one of its teams. The action is shared across
  // both routers (`routes/organization-members.ts`, `routes/team-members.ts`);
  // `resourceType` ('organization_invitation' vs 'team_invitation') and the
  // `scope` metadata field carry which one. Never carries the invitee's email.
  'organization.member_invited',
  'organization.member_invitation_revoked',
  'organization.member_invitation_reviewed',
  'project.created',
  'board.created',
  'project.archived',
  'project.restored',
  'project.updated',
  'project.deleted',
  'project.member_added',
  'project.member_removed',
  'team.created',
  'team.updated',
  'team.deleted',
  'team.member_added',
  'team.member_removed',
  'channel.created',
  'channel.updated',
  'channel.deleted',
  'channel.member_added',
  'channel.member_removed',
  'channel.visibility_changed',
  // What reported into a conversation of an agent DM now reports into another (agent-conversation-move.ts).
  'conversation.updates_moved',
  // Incoming channel webhooks (docs/standards/channel-webhooks.md). A post
  // through one is the message itself, so only managing them is audited.
  'channel.webhook_created',
  'channel.webhook_renamed',
  'channel.webhook_url_replaced',
  'channel.webhook_deleted',
  'announcement.reminder_requested',
  'announcement.cancelled',
  'agent.created',
  'agent.owner_changed',
  'agent.updated',
  'agent.member_conversations.updated',
  'agent.retired',
  'agent.restored',
  'agent.deleted',
  'agent.bound',
  'agent.unbound',
  'agent.todo_template.published',
  // The Agent Store (docs/plans/2026-10-05-agent-store/03-architecture.md →
  // "Alerts and audit"): a copy of an agent leaving its team, and a copy of a
  // listing arriving in another. Metadata is ids, the audience, counts and
  // digests — never text from a version.
  'agent_listing.draft_created',
  'agent_listing.published',
  'agent_listing.submitted',
  'agent_listing.taken_back',
  'agent_listing.approved',
  'agent_listing.changes_requested',
  'agent_listing.rejected',
  'agent_listing.withdrawn',
  'agent_listing.removed',
  'agent_listing.installed',
  // Agent triggers: arming an automation decides what runs unattended, on
  // whose identity and how often, so its full lifecycle is audited.
  'trigger.created',
  'trigger.updated',
  'trigger.deleted',
  'trigger.fired',
  'trigger.reauthorized',
  'trigger.webhook_secret_issued',
  'trigger.paused',
  'trigger.resumed',
  'ticket.work.start_requested',
  // A person's chat message passed on to a ticket's work thread as their
  // steer. Ids only; a connected app that sent it is named by its credential.
  'ticket.work_steered',
  // A person cancelled an agent's pending `check_back_in` on a ticket.
  'trigger.reminder_cancelled',
  'agent.private.paused_owner_deactivated',
  'personal_assistant.bootstrap',
  'personal_assistant.rotate',
  'personal_assistant.suspend',
  'personal_assistant.reactivate',
  'personal_assistant.access_denied',
  'tool.granted',
  'tool.revoked',
  // Several explicit-grant rows for one agent written at once (a DeepCRM
  // group switch): the rows and each verdict, all or nothing.
  'agent.tool_policy.batch_set',
  // A human-in-the-loop card (a secret request, a todo confirmation, …)
  // being answered. `resourceId` is the card id; the values a person typed
  // never enter the metadata even through redaction.
  'agent_card.responded',
  // Direct mail-form dismissal, exact human send reservation and settled send.
  // Card references/source only; submitted recipients and content stay out of metadata.
  'agent_card.dismissed',
  'agent_card.email_send_requested',
  'agent_card.email_sent',
  // A person sent a Nessie Support report from an agent's card, or Nessie
  // Support answered one. The feedback or message id only; never the text.
  'nessie_support.report_sent',
  'nessie_support.reply_sent',
  // Personal secret vault (org/team/project/personal scoped secrets stored
  // in the external Infisical vault). Reference and scope only — never the
  // plaintext value.
  'secret.created',
  'secret.rotated',
  'secret.revoked',
  'secret.access_granted',
  // A secret's name, description or login details changed; which fields, never their values.
  'secret.updated',
  // A person proved they were present (password or a sign-in code) so this
  // session may show secrets for a few minutes; and a secret's value shown to
  // that person. Who, which secret, when and from where — never the value.
  'secret.reveal_verified',
  'secret.revealed',
  // A message whose body was overwritten after a secret typed into it was
  // captured out to the vault — the plaintext must not linger in the
  // channel history or in message memory recall.
  'message.redacted',
  // A scoped setting write (org/team/project/personal). Value shape is
  // setting-specific, so the audit metadata carries the key and scope, not
  // a fixed schema.
  'setting.scoped.written',
  // A team admin marked or unmarked a member as supervised in the selected
  // team (docs/standards/member-supervision.md): who, whom, and the age band
  // set with the mark. The resource is the member.
  'member.supervision.marked',
  'member.supervision.unmarked',
  // A team admin changed how agents work for one member of the selected team
  // (docs/standards/member-agent-rules.md): a guidance line added, changed or
  // removed (the line's id and which agent it is for, never its text), the
  // member's agent hours, or the agents a supervised member may use. The
  // resource is the member; the supervised-members list is the team.
  'member.guidance.added',
  'member.guidance.updated',
  'member.guidance.removed',
  'member.agent_hours.updated',
  'member.allowed_agents.updated',
  'supervision.guidance.added',
  'supervision.guidance.updated',
  'supervision.guidance.removed',
  // Simple model choices (`inference.modelTiers`) written through their own
  // route: scope, team, on/off, tier count and lock — no model names.
  'inference.model_tiers.updated',
  'inference.evaluation.usage_evidence_appended',
  // The installation's default levels, written by the instance operator:
  // on/off, tier count, whether a credits-per-dollar conversion is set, and
  // the lock — no model names and no figures.
  'inference.model_tiers.installation_updated',
  // The installation's model tier plan, written by the instance operator:
  // tier counts per residency and whether a credits-per-dollar conversion is
  // set — no model names and no figures.
  'inference.model_tier_plan.updated',
  // An organisation's or a team's place: scope, team and value.
  'inference.model_residency.updated',
  // The organisation's "Require these settings for every team" switch.
  'inference.model_residency.required_updated',
  // Who may choose one level, at the organisation or a team: scope, team, tier, access.
  'inference.model_level_access.updated',
  // Another UnlikeOtherAI product changed something here for the person using it: the tool, the outcome
  // and the tickets it made (docs/standards/product-delegation.md). Metadata names the product.
  'product.tool_called',
  // MCP connector instances and the credentials bound to them. The
  // credential reference is audited, never the secret material itself.
  'mcp.instance.created',
  'mcp.instance.deleted',
  'mcp.credential.written',
  'mcp.credential.deleted',
  // Folder sync on a private computer: requested by the machine, then the
  // owner's allow, pause, resume, turn-off and reauthorize
  // (docs/standards/folder-sync.md). Sync writes audit as `kb.page.*`.
  ...FOLDER_SYNC_AUDIT_ACTIONS,
  'executor.access_change.prepared',
  'executor.access_change.confirmed',
  'executor.access_change.rejected',
  'executor.access_change.expired',
  'executor.pairing.claimed',
  'executor.pairing.confirmed',
  'executor.pairing.rejected',
  'executor.pairing.replaced',
  'executor.pairing.expired',
  // The computer removed this team's connection and signed off with its key.
  'executor.pairing.signed_off',
  'executor.workspace_promotion.prepared',
  'executor.workspace_promotion.confirmed',
  'executor.workspace_promotion.rejected',
  'executor.run.launched',
  'executor.lease.created',
  'executor.run.carried',
  'executor.lease.ended',
  // A person pressed Close on one coding session on their own machine.
  // `resourceId` is the session id; nothing it said or did is recorded.
  'executor.coding_session.close_requested',
  'executor.browser.action.dispatched',
  'executor.command.run.dispatched',
  'approval.created',
  'approval.approved',
  'approval.rejected',
  'approval.expired',
  'pricing.created',
  'pricing.updated',
  'pricing.deleted',
  'policy.created',
  'policy.updated',
  'policy.deleted',
  'policy.evaluated',
  /** A run wrote what it read into a team-readable surface on its live requester's authority, or was refused. */
  'disclosure.write_release',
  'kb.space.created',
  'kb.space.updated',
  'kb.space.archived',
  'kb.page.created',
  'kb.page.updated',
  'kb.page.published',
  'kb.page.body_shared',
  'kb.page.moved',
  'kb.page.restored',
  'kb.page.archived',
  // A person asked for an item's indexing to be tried again after the queue
  // job exhausted its attempts (the Finder's "Retry indexing").
  'kb.page.reindexed',
  // Person-to-person sharing of a page in the sharer's own personal space.
  // Revoking is a hard delete, so these three entries are the whole history a
  // share leaves behind.
  'kb.page.shared',
  'kb.page.public_link_created',
  'kb.page.public_link_revoked',
  'kb.page.share_changed',
  'kb.page.unshared',
  'kb.librarian.ensured',
  'kb.search.summarized',
  'kb.annotation.created',
  'kb.annotation.replied',
  'kb.annotation.resolved',
  'kb.annotation.reopened',
  'kb.annotation.updated',
  'kb.annotation.deleted',
  // Spreadsheets. `batch_applied` is the per-edit row: it carries the seq, the
  // client op id, the structural kind and the touched rectangles, so the
  // journal's order is reconstructible from the audit trail alone, and the
  // agent id / run id / credential id when a program made the change.
  'kb.spreadsheet.batch_applied',
  'kb.spreadsheet.snapshot',
  'kb.spreadsheet.imported',
  'kb.spreadsheet.restored',
  'kb.spreadsheet.engine_migrated',
  // A filter model whose range no longer described its sheet. Said out loud
  // rather than repaired in silence: it is a fact about somebody's document.
  'kb.spreadsheet.filter_dropped',
  'push.credential.uploaded',
  'push.credential.deleted',
  'push.credential.tested',
  'workflow.template.created',
  'workflow.template.updated',
  'workflow.template.deleted',
  'workflow.installation.installed',
  'workflow.installation.updated',
  'workflow.run.started',
  'workflow.run.cancelled',
  'workflow.run.retried',
  'workflow.step_run.skipped',
  'workflow.step_run.blocked',
  'workflow.step_run.unblocked',
  'comms.connection.created',
  'comms.connection.disconnected',
  'comms.connection.data_deleted',
  'comms.connection.capabilities_changed',
  // Hosted agent mailboxes. Every outbound send is audited (with the approval
  // id when one gated it), as is every mailbox lifecycle change and every
  // bounce/complaint the deployment's SES account reports back.
  'email.mailbox.created',
  'email.mailbox.updated',
  // A person switched an agent's emails on or off for themselves (docs/standards/agent-email-subscribers.md).
  'agent.email_subscription.updated',
  'email.mailbox.deleted',
  'email.sent',
  'email.send_failed',
  'email.received',
  'email.mailbox.sender_added',
  'email.mailbox.sender_removed',
  'email.message.spam',
  'email.message.block',
  'email.message.restore',
  'email.message.release',
  'email.bounced',
  'email.complained',
  'email.domain.created',
  'email.domain.verified',
  'email.domain.revoked',
  // Personal model subscriptions. Metadata only — a link's credential and its
  // vault location never enter the audit trail.
  'model_subscription.linked',
  'model_subscription.relinked',
  'model_subscription.disconnected',
  // Gmail is a state machine: a held draft is not delivered, and a provider
  // timeout is not evidence that delivery failed. Keep every transition
  // explicit and content-free in the audit chain.
  'gmail.draft.held',
  'gmail.draft.undone',
  'gmail.draft.sent',
  'gmail.draft.delivery_unknown',
  'gmail.send_grant.created',
  'gmail.send_grant.revoked',
  // Connected SMTP/IMAP mailboxes (agent email Model A). The address and the
  // scope are recorded; the username and password never are.
  'mailbox.connection.created',
  // Which fields an edit changed; never their values.
  'mailbox.connection.updated',
  'mailbox.connection.deleted',
  'mailbox.access.granted',
  'mailbox.access.revoked',
  'mail.sync.settings.updated',
])
export type AuditAction = z.infer<typeof AuditActionSchema>
