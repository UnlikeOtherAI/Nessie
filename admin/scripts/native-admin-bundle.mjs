import { createHash } from 'node:crypto'
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const RELEASE_META = /\s*<meta name="nessie-admin-release" content="[a-f0-9]{64}">/g
const excluded = (path) => path === 'sw.js' || path === 'native-admin-cache-worker.js'
  || path === 'admin-version.json' || path.startsWith('native-admin-bundles/') || path.startsWith('e2e/')
  || path.endsWith('.map') || /\.(?:br|gz)\.[^.]+$/.test(path)

const inventory = async (root, prefix = '') => {
  const files = []
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = `${prefix}${entry.name}`
    if (excluded(path)) continue
    if (entry.isDirectory()) files.push(...await inventory(root, `${path}/`))
    else if (entry.isFile()) files.push(path)
    else throw new Error(`Admin bundle contains a non-regular file: ${path}`)
  }
  return files.sort()
}

/** Final-output inventory includes public files, lazy chunks, workers, fonts and WASM. */
export const writeNativeAdminBundle = async (root) => {
  const paths = await inventory(root)
  if (!paths.includes('index.html')) throw new Error('Admin bundle has no index.html')
  const content = new Map(await Promise.all(paths.map(async (path) => [path, await readFile(join(root, path))])))
  const html = content.get('index.html').toString('utf8').replace(RELEASE_META, '').replace(/\s*<\/head>/, '</head>')
  if (!html.includes('</head>')) throw new Error('Admin entry has no head')
  content.set('index.html', Buffer.from(html))
  const version = digest(JSON.stringify(paths.map((path) => [path, digest(content.get(path))])))
  const entry = html.replace('</head>', `<meta name="nessie-admin-release" content="${version}"></head>`)
  content.set('index.html', Buffer.from(entry))
  const manifest = JSON.stringify({ schema: 1, version, files: paths.map((path) => ({
    url: `/${path}`, bytes: content.get(path).length, sha256: digest(content.get(path)),
  })) })
  const descriptor = JSON.stringify({ schema: 1, version, manifestSha256: digest(manifest) })
  await mkdir(join(root, 'native-admin-bundles'), { recursive: true })
  await writeFile(join(root, 'index.html'), entry)
  await writeFile(join(root, 'native-admin-bundles', `${version}.json`), manifest)
  // Written last: every file described by this pointer is already present.
  await writeFile(join(root, 'admin-version.json'), descriptor)
  return { version, files: paths.length, bytes: [...content.values()].reduce((sum, bytes) => sum + bytes.length, 0) }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../dist')
  process.stdout.write(`${JSON.stringify(await writeNativeAdminBundle(root))}\n`)
}
