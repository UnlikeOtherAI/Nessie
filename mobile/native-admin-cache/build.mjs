import { build } from 'esbuild'

/** Bundle the native bootstrap with no runtime network dependencies. */
export const buildDocumentScript = async (entry, globalName) => {
  const result = await build({entryPoints:[entry], bundle:true, format:'iife', globalName,
    platform:'browser', write:false})
  return result.outputFiles[0].text
}
