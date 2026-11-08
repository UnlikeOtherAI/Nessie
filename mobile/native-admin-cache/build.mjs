import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)

/** Bundle the native bootstrap and its pinned module loader without runtime network dependencies. */
export const buildDocumentScript = async (entry, globalName) => {
  const shim = await readFile(require.resolve('es-module-shims/wasm'), 'utf8')
  const result = await build({entryPoints:[entry], bundle:true, format:'iife', globalName,
    platform:'browser', write:false, plugins:[{name:'native-module-shim', setup(build) {
      build.onResolve({filter:/^nessie-module-shim-source$/}, () => ({path:'shim', namespace:'native-shim'}))
      build.onLoad({filter:/.*/, namespace:'native-shim'}, () => ({contents:'export default ' + JSON.stringify(shim)}))
    }}]})
  return result.outputFiles[0].text
}
