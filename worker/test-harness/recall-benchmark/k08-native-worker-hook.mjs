import { createHash } from 'node:crypto'
import { realpathSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const anchor = 'export const createRunInference ='
const tagger = new URL('./k08-native-call-site.mjs', import.meta.url)

export function bindK08CallSite(workerFile, expectedSha256, onBound) {
  if (!/^[a-f0-9]{64}$/u.test(expectedSha256)) throw new Error('The worker hook needs a pinned compiled source')
  const url = pathToFileURL(realpathSync(workerFile)).href
  return registerHooks({
    load(resolved, context, nextLoad) {
      const loaded = nextLoad(resolved, context)
      if (resolved !== url) return loaded
      const code = loaded.source?.toString('utf8')
      if (loaded.format !== 'module' || typeof code !== 'string'
        || createHash('sha256').update(code).digest('hex') !== expectedSha256
        || code.split(anchor).length !== 2) throw new Error('The pinned worker hook could not be attached')
      const source = code.replace(anchor, 'const createRunInference =')
        + '\nimport { tagK08InferenceFactory as tagG4 } from ' + JSON.stringify(tagger.href) + ';'
        + '\nconst hookedCreateRunInference = tagG4(createRunInference);'
        + '\nexport { hookedCreateRunInference as createRunInference };\n'
      onBound()
      return { ...loaded, source }
    },
  })
}

export function installK08CallSite() {
  const source = join(process.env.K08_SOURCE, 'worker', 'dist', 'run', 'execute', 'run-inference.js')
  const sha256 = process.env.G4_WORKER_INFERENCE_SHA256
  return bindK08CallSite(source, sha256, () => writeFileSync(
    join(process.env.K08_RECEIPT_ROOT, 'transport-hook.json'),
    JSON.stringify({ attached: true, compiledWorkerSha256: sha256 }) + '\n', { flag: 'wx' },
  ))
}
