import { parseYaml } from '@nessie/wireframes'

/** The browsing surface exposes page names, while package files remain intact. */
export const wireframePages = (files: Record<string, string>): { path: string; name: string }[] =>
  Object.keys(files).filter(path => path.startsWith('content/pages/') && /\.ya?ml$/u.test(path))
    .sort().flatMap(path => {
      const document = parseYaml(files[path], path) as { documentType?: string; page?: { name?: unknown } }
      if (document?.documentType !== 'page') return []
      const name = typeof document.page?.name === 'string' ? document.page.name.trim() : ''
      return [{ path, name: name || path.split('/').at(-1)!.replace(/\.ya?ml$/u, '') }]
    })
