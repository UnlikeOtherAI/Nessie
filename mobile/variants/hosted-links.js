// Only routes that open inside the installed app. Keep these sections in step
// with the hosted URL parser and the Apple association files.
const workSections = [
  'admin', 'alerts', 'browser-window', 'calendar', 'channels', 'comms', 'dev',
  'documents', 'feedback', 'finance', 'knowledge-base', 'mail', 'news',
  'projects', 'search', 'settings', 'threads', 'unread-messages',
]
const appHost = 'app.nessie.works'
const familyHost = 'family.nessie.works'
const rootHost = 'nessie.works'

const filter = (host, paths) => ({
  action: 'VIEW',
  autoVerify: true,
  category: ['BROWSABLE', 'DEFAULT'],
  data: paths.map(path => ({ scheme: 'https', host, ...path })),
})
const exactAndChildren = path => [{ path }, { pathPrefix: `${path}/` }]

const hostedLinks = (family) => {
  if (family) return {
    associatedDomains: [`applinks:${familyHost}`],
    intentFilters: [filter(familyHost, [{ path: '/app' }, { path: '/app/' }, ...exactAndChildren('/app/family')])],
  }
  const work = workSections.flatMap(section => exactAndChildren(`/${section}`))
  const tenant = workSections.flatMap(section => [
    { pathPattern: `/.*/${section}` }, { pathPattern: `/.*/${section}/.*` },
  ])
  return {
    associatedDomains: [`applinks:${appHost}`, `applinks:*.${rootHost}`],
    intentFilters: [filter(appHost, work), filter(`*.${rootHost}`, tenant)],
  }
}

module.exports = { hostedLinks, workSections }
