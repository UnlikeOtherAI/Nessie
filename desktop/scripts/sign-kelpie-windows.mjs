import { readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { signWindowsArtifacts } from '../../executor/scripts/windows-sign.mjs'

const directory = resolve(process.argv[2])
const files = (await readdir(directory)).filter(name => /\.(exe|dll)$/i.test(name)).sort()
if (!files.includes('nessie_kelpie.exe') || !files.includes('nessie_kelpie.dll') || !files.includes('chrome_elf.dll')) {
  throw new Error('The complete Kelpie Windows runtime must be staged before signing')
}
const preserveCompiler = process.argv[3] === '--microsoft-compiler-catalog'
await signWindowsArtifacts(files.filter(name => !(preserveCompiler && name === 'd3dcompiler_47.dll'))
  .map(name => resolve(directory, name)))
