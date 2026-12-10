import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Bundle the native bootstrap with no runtime network dependencies. */
export const buildDocumentScript = async (entry, globalName) => {
  const result = await build({entryPoints:[entry], bundle:true, minify:true, format:'iife', globalName,
    platform:'browser', write:false})
  return result.outputFiles[0].text
}

export const readNativeAdminContentPolicy = async root => {
  const nginx = await readFile(join(root, 'infrastructure/docker/admin-nginx.conf'), 'utf8')
  const base = /set \$csp_base "([^"\n]+)";/.exec(nginx)?.[1]
  if (!base) throw new Error('Admin content policy not found')
  return base.replace("script-src 'self'", "script-src 'self' blob: 'nonce-__NESSIE_NONCE__'")
    .replace("style-src 'self'", "style-src 'self' blob:")
    .replace("font-src 'self'", "font-src 'self' blob:") + "; worker-src 'self' blob:"
}
