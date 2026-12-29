// Both permission pickers capture the selected team when they mount. Let the
// real session provider admit that team from a local response on every load.
export const installPermissionSession = async (context, admission) => {
  await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'permissions-fixture'))
  // Keep the delay and the response on one handler. A page-level fallback
  // would hand the same intercepted request to a second route handler.
  await context.route('**/api/auth/me', async route => {
    if (admission) await admission
    await route.fulfill({ json: { data: {
      auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
      context: { bootstrapMode: false, channelId: null, organizationId: 'demo', projectId: null, teamId: 'design' },
      session: { issuedAt: '2026-10-12T00:00:00Z', sessionId: 'session' },
      user: { id: 'alex', displayName: 'Alex', email: 'alex@example.test', roleIds: ['member'] },
    } } })
  })
}
