// Both permission pickers capture the selected team when they mount. Let the
// real session provider admit that team from a local response on every load.
export const installPermissionSession = async context => {
  await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'permissions-fixture'))
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: { data: {
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
    context: { bootstrapMode: false, channelId: null, organizationId: 'demo', projectId: null, teamId: 'design' },
    session: { issuedAt: '2026-10-12T00:00:00Z', sessionId: 'session' },
    user: { id: 'alex', displayName: 'Alex', email: 'alex@example.test', roleIds: ['member'] },
  } } }))
}
