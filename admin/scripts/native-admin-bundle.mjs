import { createHash } from 'node:crypto'
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileReleaseNotes, readReleaseNotes, writeReleaseNotes } from './release-notes.mjs'

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const RELEASE_META = /\s*<meta name="nessie-admin-release" content="[a-f0-9]{64}">/g
const excluded = (path) => path === 'sw.js' || path.startsWith('native-admin-cache-') && path.endsWith('.js')
  // Nginx serves these isolated iframe documents with their own policies.
  || path === 'html-prototype-preview.html'
  || path === 'builderella.html'
  || path === '.nessie-native-admin-version.json' || path.startsWith('native-admin-bundles/') || path.startsWith('e2e/')
  || path.startsWith('.nessie-native-admin/')
  || path.endsWith('.map') || /\.(?:br|gz)\.[^.]+$/.test(path)

const inventory = async (root, prefix = '') => {
  const files = []
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = `${prefix}${entry.name}`
    if (excluded(path)) continue
    if (entry.isDirectory()) files.push(...await inventory(root, `${path}/`))
    else if (!entry.isFile()) throw new Error(`Admin bundle contains a non-regular file: ${path}`)
    else if (/\.html$/i.test(path) && path !== 'index.html') {
      throw new Error(`Installed admin updaters cannot cache this HTML document: ${path}`)
    } else files.push(path)
  }
  return files.sort()
}

/** Final-output inventory includes public files, lazy chunks, workers, fonts and WASM. */
export const writeNativeAdminBundle = async (root, { versionBase, notesDirectory = fileURLToPath(new URL('../release-notes/', import.meta.url)) } = {}) => {
  const base = versionBase ?? JSON.parse(await readFile(new URL('../release-version.json', import.meta.url), 'utf8')).version
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.0$/.test(base)) throw new Error('Admin release base must be MAJOR.MINOR.0')
  const notes = compileReleaseNotes(await readReleaseNotes(notesDirectory))
  const locales = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']
  const copies = Object.fromEntries(await Promise.all(locales.map(async (locale) => [locale,
    JSON.parse(await readFile(new URL(`../src/i18n/locales/${locale}/nativeShell.json`, import.meta.url), 'utf8')).adminCacheRecovery,
  ])))
  await writeFile(join(root, 'native-admin-cache-copy.js'),
    `self.nessieNativeAdminCacheCopy = ${JSON.stringify(copies).replaceAll('<', '\\u003c')};\n`)
  const paths = await inventory(root)
  // Cache controllers update independently, but their changed bytes still define a new admin release.
  const controls = (await readdir(root)).filter((path) => path === 'sw.js'
    || path.startsWith('native-admin-cache-') && path.endsWith('.js')).sort()
  const controlHashes = await Promise.all(controls.map(async (path) => [path, digest(await readFile(join(root, path)))]))
  if (!paths.includes('index.html')) throw new Error('Admin bundle has no index.html')
  const content = new Map(await Promise.all(paths.map(async (path) => [path, await readFile(join(root, path))])))
  const html = content.get('index.html').toString('utf8').replace(RELEASE_META, '')
    .replace(/\s*<meta name="nessie-admin-release-base" content="[0-9.]+">/g, '')
    .replace(/\s*<\/head>/, '</head>')
    .replace('</head>', `<meta name="nessie-admin-release-base" content="${base}"></head>`)
  if (!html.includes('</head>')) throw new Error('Admin entry has no head')
  content.set('index.html', Buffer.from(html))
  const version = digest(JSON.stringify({ runtime: paths.map((path) => [path, digest(content.get(path))]), controls: controlHashes, notes: notes.sha256 }))
  const entry = html.replace('</head>', `<meta name="nessie-admin-release" content="${version}"></head>`)
  content.set('index.html', Buffer.from(entry))
  const manifest = JSON.stringify({ schema: 1, version, files: paths.map((path) => ({
    url: `/${path}`, bytes: content.get(path).length, sha256: digest(content.get(path)),
  })) })
  const descriptor = JSON.stringify({ schema: 1, version, manifestSha256: digest(manifest) })
  const archive = join(root, '.nessie-native-admin')
  await mkdir(join(archive, 'objects'), { recursive: true })
  await mkdir(join(archive, 'manifests'), { recursive: true })
  await writeFile(join(archive, 'release-id'), version)
  await writeFile(join(archive, 'release-base'), base)
  await writeFile(join(archive, 'current.json'), descriptor)
  for (const file of JSON.parse(manifest).files) {
    const object = `${file.sha256}${extname(file.url) || '.bin'}`
    await writeFile(join(archive, 'objects', object), content.get(file.url.slice(1)), { flag: 'wx' }).catch((error) => {
      if (error.code !== 'EEXIST') throw error
    })
    if (digest(await readFile(join(archive, 'objects', object))) !== file.sha256) {
      throw new Error(`Immutable admin object differs: ${object}`)
    }
  }
  await writeReleaseNotes(archive, version, notes)
  await writeFile(join(root, 'index.html'), entry)
  await writeFile(join(archive, 'manifests', `${version}.json`), manifest)
  // Written last: every file described by this pointer is already present.
  await writeFile(join(root, '.nessie-native-admin-version.json'), descriptor)
  return { version, files: paths.length, bytes: [...content.values()].reduce((sum, bytes) => sum + bytes.length, 0) }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../dist')
  process.stdout.write(`${JSON.stringify(await writeNativeAdminBundle(root))}\n`)
}
