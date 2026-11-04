// Write a Brotli and a gzip copy beside every compressible file in the built
// admin's fingerprinted asset directory, at the highest levels, once per
// build. The admin nginx serves these copies instead of compressing on each
// request (infrastructure/docker/admin-nginx.conf) and falls back to the
// original file when a copy is missing.
//
//   node scripts/precompress-dist.mjs [distDir]
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'

const brotli = promisify(brotliCompress)
const gzipAsync = promisify(gzip)

export const ASSETS_DIR = 'admin-assets'
/** Text formats the nginx asset locations serve precompressed. Images and fonts are already compressed. */
export const COMPRESSIBLE_EXTENSIONS = new Set(['.js', '.mjs', '.css', '.svg', '.json', '.wasm'])

const COPY_SUFFIX = /\.(?:br|gz)$/

/** `index-a1.js` → `index-a1.br.js`: the real extension stays last, so nginx still sends its Content-Type. */
export const precompressedPath = (path, encoding) => {
  const extension = extname(path)
  return `${path.slice(0, -extension.length)}.${encoding}${extension}`
}

const compressibleFiles = async (directory) => {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    const extension = extname(entry.name)
    if (entry.isDirectory()) files.push(...await compressibleFiles(path))
    else if (COMPRESSIBLE_EXTENSIONS.has(extension)
      && !COPY_SUFFIX.test(entry.name.slice(0, -extension.length))) files.push(path)
  }
  return files
}

const compressFile = async (path) => {
  const source = await readFile(path)
  const [br, gz] = await Promise.all([
    brotli(source, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
        [constants.BROTLI_PARAM_SIZE_HINT]: source.length,
      },
    }),
    gzipAsync(source, { level: constants.Z_BEST_COMPRESSION }),
  ])
  await Promise.all([
    writeFile(precompressedPath(path, 'br'), br),
    writeFile(precompressedPath(path, 'gz'), gz),
  ])
}

export const precompress = async (distDir) => {
  const queue = await compressibleFiles(join(distDir, ASSETS_DIR))
  const workers = Array.from({ length: Math.max(1, Math.min(4, availableParallelism())) }, async () => {
    for (let path = queue.pop(); path; path = queue.pop()) await compressFile(path)
  })
  await Promise.all(workers)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const distDir = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
  const started = Date.now()
  await precompress(distDir)
  console.log(`precompressed ${ASSETS_DIR} in ${((Date.now() - started) / 1000).toFixed(1)} s`)
}
