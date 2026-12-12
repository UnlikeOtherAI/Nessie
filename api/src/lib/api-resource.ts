/**
 * Resolve a registered HTTP template to its policy resource. A server boundary
 * is not a team permission. For example the dashboards in integrations still
 * belong to Projects, and an agent's mailbox still belongs to Communications.
 * Only Fastify templates (never request parameters) determine this mapping.
 */
export function apiResourceTemplate(template: string): string {
  if (!template.startsWith('/api/v1/')) return template
  const [, , , section, ...segments] = template.split('/')
  const [first = ''] = segments
  const resource = () => '/api/' + segments.join('/')
  const rooted = (name: string) => ['/api', name, ...segments].join('/')
  switch (section) {
    case 'agents':
      return ['agent-cards', 'agent-portraits', 'agent-store', 'agent-templates', 'channels', 'designer',
        'experience', 'memory', 'outcome-jobs', 'plans', 'platform-skills', 'recruits', 'runs', 'super', 'thoughts',
        'threads', 'todos', 'voice'].includes(first) ? resource() : rooted('agents')
    case 'tasks':
      return first === 'threads' ? resource() : rooted('tasks')
    case 'knowledge':
      return rooted('knowledge-base')
    case 'tables':
    case 'finance':
      return rooted(section)
    case 'executors':
      return !first || first.startsWith(':') || first === 'folder-sync' || first === 'attention'
        ? rooted('executors') : resource()
    case 'inference':
      return first === 'agents' ? resource() : rooted('inference')
    case 'integrations':
      return first === 'products' ? rooted('integrations') : resource()
    case 'comms':
      return first === 'agents' || first === 'voice' ? resource() : rooted('comms')
    case 'workflows':
      return !first || first.startsWith(':') ? rooted('workflows') : resource()
    default:
      return resource()
  }
}
