import type { DocumentPackage } from './document-package.js'

/**
 * A new wireframe: one empty page under a header with its name. It is written
 * as YAML the way the designer writes it (`wireframe-guide.ts` in the worker),
 * so the first change reads like the file it lands in.
 */
export const starterWireframe = (labels: { title: string; home: string }): DocumentPackage => {
  // A JSON string is a YAML string, whatever the person typed.
  const title = JSON.stringify(labels.title)
  const file = (documentType: string, id: string, body: string): string =>
    `documentType: ${documentType}\nspecVersion: "1.1"\nid: ${id}\n${body}`
  return { formatVersion: 1, type: 'wireframe', settings: { mode: 'card' }, files: {
    'content/manifest.yaml': file('manifest', 'manifest',
      `manifest: {projectId: wireframe, name: ${title}, schemaVersion: "1.1"}\n`),
    'content/sitemap.yaml': file('sitemap', 'sitemap', `defaultTemplate: main
routes:
  - {id: home, path: /, page: home}
`),
    'content/templates.yaml': file('templates', 'templates', `templates:
  main:
    layout: {type: stack, gap: 0, padding: 0, align: stretch}
    regions:
      - id: header
        kind: persistent
        role: header
        layout: {type: row, gap: 16, padding: 16, align: center, justify: space-between}
        children:
          - {id: brand, component: heading, props: {text: ${title}, level: 4}}
      - id: main
        kind: slot
        role: main
        layout: {type: stack, gap: 40, padding: 32, align: stretch}
`),
    'content/pages/home.yaml': file('page', 'home', `page:
  id: home
  name: ${JSON.stringify(labels.home)}
  template: main
  viewport: {device: web}
  slots:
    - slotId: main
      content: []
`),
  } }
}
