import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

// Preparation embeds these digests in the signed/manifest-pinned CLI bundle.
// A writable adjacent manifest cannot change which dependency bytes we import.
declare const __NESSIE_BROWSER_DEPENDENCIES__: Record<string, string>
export const verifyBrowserDependencies = async (): Promise<void> => {
  if (process.env.NESSIE_EXECUTOR_PACKAGED_CLI !== '1') return
  if (typeof __NESSIE_BROWSER_DEPENDENCIES__ === 'undefined') throw new Error('Browser dependencies are not packaged.')
  const root = dirname(process.argv[1]!)
  for (const [relative, expected] of Object.entries(__NESSIE_BROWSER_DEPENDENCIES__)) {
    const path = join(root, relative)
    const entry = await lstat(path)
    if (!entry.isFile() || entry.isSymbolicLink()
      || createHash('sha256').update(await readFile(path)).digest('hex') !== expected) {
      throw new Error('Packaged browser dependencies failed release integrity verification.')
    }
  }
}
