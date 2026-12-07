/**
 * Admin › Overview (`GET /api/admin/overview`): only the things an
 * administrator has to decide, each counted — never named beyond what the page
 * it opens would show this person — and each present only when it is theirs.
 * An item with nothing to decide is absent, never a zero; an item that could
 * not be checked is named in `unavailable`, never read as nothing.
 */
export type AdminOverviewItem = 
/** Invitations sent and not yet accepted, some perhaps waiting for approval. */
{
    awaitingApproval: number;
    capped: boolean;
    count: number;
    kind: 'invitations_waiting';
}
/** Schedules and triggers that stopped running; one names itself so its page opens directly. */
 | {
    count: number;
    kind: 'schedules_stopped';
    needsSignIn: number;
    triggerId?: string;
}
/** Tickets an agent's standing machine access is holding because its computers are offline. */
 | {
    kind: 'work_waiting_for_computer';
    tickets: number;
    triggerId: string;
    triggerName: string;
}
/**
 * Accounts the company holds whose status is Needs attention, counted from
 * the accounts read model: one team's shared accounts (with `teamId`), or
 * the organisation's own (without) — the rows Company connections lists at
 * that scope.
 */
 | {
    count: number;
    kind: 'accounts_need_attention';
    teamId?: string;
}
/** Automatic team access rules whose grant needs re-authorising; one names itself. */
 | {
    count: number;
    kind: 'automatic_access_needs_reauthorization';
    ruleId?: string;
}
/**
 * Teams whose DeepCRM tool list stopped being kept up to date because the
 * sign-in it is kept with no longer verifies; one names its team.
 */
 | {
    count: number;
    kind: 'deep_crm_sync_needs_reauthorization';
    teamId?: string;
}
/**
 * Models turned off that agents still run on: the organisation's decisions,
 * or (with `teamId`) one team's.
 */
 | {
    agents: number;
    kind: 'models_disabled_in_use';
    models: number;
    teamId?: string;
};
export type AdminOverviewKind = AdminOverviewItem['kind'];
/** The sources that answer through the sign-in provider, which can be unreachable. */
export type AdminOverviewUncheckable = 'automatic_access' | 'invitations';
export type AdminOverviewResponse = {
    items: AdminOverviewItem[];
    unavailable: AdminOverviewUncheckable[];
};
