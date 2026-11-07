import type { DocumentPackage } from './document-package.js'

export const starterWireframe = (
  labels: { title: string; home: string; about: string; footer: string },
): DocumentPackage => {
  const documents = {
    'manifest.yaml': { documentType: 'manifest', id: 'manifest', manifest: {
      projectId: 'wireframe', name: labels.title, schemaVersion: '1.1',
    } },
    'sitemap.yaml': { documentType: 'sitemap', id: 'sitemap', defaultTemplate: 'main', routes: [
      { id: 'home', path: '/', page: 'home' }, { id: 'about', path: '/about', page: 'about' },
    ] },
    'templates.yaml': { documentType: 'templates', id: 'templates', templates: { main: {
      layout: { type: 'stack', gap: 16, padding: 24 }, regions: [
        { id: 'main', kind: 'slot' },
        { id: 'footer', kind: 'persistent', children: [{ id: 'shared_footer', use: 'shared.footer' }] },
      ],
    } } },
    'components.yaml': { documentType: 'components', id: 'components',
      imports: { shared: 'components/footer.yaml' }, components: {} },
    'components/footer.yaml': { documentType: 'components', id: 'footer_components', components: {
      footer: { root: { id: 'footer', component: 'text', props: { text: labels.footer } } },
    } },
    ...Object.fromEntries(['home', 'about'].map((id, index) => [`pages/${id}.yaml`, {
      documentType: 'page', id, page: { id, template: 'main', viewport: { device: 'web', width: 960, height: 720 },
        slots: [{ slotId: 'main', content: [
          { id: `${id}_heading`, component: 'heading', props: { text: index ? labels.about : labels.home, level: 1 } },
          { id: `${id}_link`, component: 'button', props: { label: index ? labels.home : labels.about },
            interaction: [{ type: 'navigation', targetRoute: index ? 'home' : 'about' }] },
        ] }],
      },
    }])),
  }
  // JSON is a YAML 1.2 subset; the agent can edit it as YAML without a second serializer in the entry chunk.
  return { formatVersion: 1, type: 'wireframe', settings: { mode: 'card' },
    files: Object.fromEntries(Object.entries(documents).map(([path, body]) =>
      [`content/${path}`, JSON.stringify({ specVersion: '1.1', ...body }, null, 2) + '\n'])) }
}
