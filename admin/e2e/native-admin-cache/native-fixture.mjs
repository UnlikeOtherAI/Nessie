import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { writeNativeAdminBundle } from '../../scripts/native-admin-bundle.mjs'

/** The same observer and final-output inventory instrument both native phases. */
export const prepareNativeFixture = async (source, directory) => {
  if (await stat(directory).catch(() => null)) throw new Error('Use a fresh native fixture directory')
  await mkdir(directory, { recursive: true })
  await cp(resolve(source), directory, { recursive: true })
  await cp(new URL('./native-observer.js', import.meta.url), resolve(directory, 'native-cache-observer.js'))
  await writeFile(resolve(directory, 'index.html'), (await readFile(resolve(directory, 'index.html'), 'utf8'))
    .replace('</head>', '<script src="/native-cache-observer.js"></script></head>'))
  return writeNativeAdminBundle(directory)
}
