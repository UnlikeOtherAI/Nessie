import type { AppDetailRecord, MandatoryAppSettings, MandatoryScope } from '@nessie/schemas'

export function mandatoryFixture(base: AppDetailRecord, role: string | null, failFirstRead: boolean) {
  const team = '55555555-5555-4555-8555-555555555555'
  const organization = '77777777-7777-4777-8777-777777777777'
  const apps = ['Asana', 'Stripe', 'Fermentea'].map((title, index) => ({
    kind: 'connect_app' as const, targetId: `11111111-1111-4111-8111-11111111111${index}`, title, sortOrder: index,
  }))
  const rules: MandatoryAppSettings['rules'] = []
  let refused = false
  const completed = new Set<string>(JSON.parse(sessionStorage.getItem('mandatory-fixture-completed') ?? '[]'))
  return {
    get(path: string) {
      if (path === '/api/v1/integrations/mandatory-actions') return apps.filter(app => !completed.has(app.targetId))
      if (path.endsWith('/mandatory-actions')) return { manageTeam: role === 'team' || role === 'organization',
        manageOrganization: role === 'organization', rules: [...rules] }
      const app = apps.find(a => path === '/api/v1/integrations/apps/' + a.targetId)
      if (app && failFirstRead && !refused) {
        refused = true
        throw new Error('App details unavailable')
      }
      if (app) return { ...base, displayName: app.title, slug: app.title.toLowerCase(), id: app.targetId,
        authMethod: 'none', connections: [], connectionCount: 0, state: 'available' }
    },
    put(body: { scopeType: MandatoryScope; projectId?: string; required: boolean; sortOrder: number }) {
      const scopeId = body.scopeType === 'team' ? team : body.scopeType === 'organization' ? organization : body.projectId!
      const index = rules.findIndex(rule => rule.scopeType === body.scopeType && rule.scopeId === scopeId)
      if (index >= 0) rules.splice(index, 1)
      if (body.required) rules.push({ scopeType: body.scopeType, scopeId, sortOrder: body.sortOrder })
      return { required: body.required }
    },
    connect(path: string) {
      const app = apps.find(a => path === '/api/v1/integrations/apps/' + a.title.toLowerCase() + '/connect')
      if (!app) throw new Error('Unexpected fixture connection')
      completed.add(app.targetId)
      sessionStorage.setItem('mandatory-fixture-completed', JSON.stringify([...completed]))
      return { connectionId: app.targetId, status: 'connected', toolCount: 0 }
    },
  }
}
