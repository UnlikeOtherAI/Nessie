/** Complete companion projections for browser fixtures using the session provider. */
export const shellBootFixture = (me, overrides = {}) => ({
  me,
  organization: { id: me.context.organizationId, name: 'Fixture organisation', role: 'owner',
    logoAttachmentId: null, stripImageMetadata: true, nameManagedExternally: false,
    administration: { status: 'allowed' }, theme: null },
  themes: { themes: [], effectiveDefault: 'nessie', organizationDefault: null, teamDefault: null,
    canManageOrganization: false, canManageTeam: false },
  billingAccess: me.auth.providerType === 'uoa' ? {
    schema_version: 1, generated_at: new Date().toISOString(),
    subject: { product: 'nessie', organisation_id: me.context.organizationId,
      team_id: me.context.teamId, user_id: me.user.id }, can_manage_billing: false,
    access: { allowed: true, status: 'paid', deadline: null }, consumables: { available: true },
  } : null,
  tenantTeam: { team: null }, siteAgentPilot: { enabled: false, canTeach: false },
  ...overrides,
})
