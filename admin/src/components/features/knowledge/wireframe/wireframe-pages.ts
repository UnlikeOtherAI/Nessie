import { parseYaml } from '@nessie/wireframes'

/** The browsing surface exposes page names, while package files remain intact. */
export const wireframePages = (files: Record<string, string>): { path: string; name: string }[] =>
  Object.keys(files).filter(path => path.startsWith('content/pages/') && /\.ya?ml$/u.test(path))
    .sort().map(path => {
      const document = parseYaml(files[path], path) as { page?: { name?: string } }
      return { path, name: document.page?.name?.trim() || path.split('/').at(-1)!.replace(/\.ya?ml$/u, '') }
    })
