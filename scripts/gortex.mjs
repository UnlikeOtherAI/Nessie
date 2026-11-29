import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const version = 'v0.64.11'
const releases = {
  'win32-x64': ['windows_amd64.zip', 'fb39300379b9c60b4e31a54659e9e379aab343ddc16c714ae385a3f94c70a34b'],
  'darwin-arm64': ['darwin_arm64.tar.gz', 'c53042ce268622299bdb2c36c354bb90caff0b0f1982774d13ed8e08f5e3b1c1'],
  'darwin-x64': ['darwin_amd64.tar.gz', '5e0b4abc06c315dd10a77766e23c603bf325868df47082af74de3d585a11722f'],
  'linux-x64': ['linux_amd64.tar.gz', 'dc137254d81fa1dca6a3db4239f2d3c045dbbca66b0b07870b4e512d256a2bc7'],
  'linux-arm64': ['linux_arm64.tar.gz', '4a6d0ed502673c86451608ad625b52601054a630af627de911a7c6f9d01eeeb0'],
}
const toolRoot = process.env.NESSIE_GORTEX_CACHE || join(homedir(), '.gortex', 'bin', 'nessie')
const cache = resolve(toolRoot, version, process.platform + '-' + process.arch)
const name = process.platform === 'win32' ? 'gortex.exe' : 'gortex'
const binary = join(cache, name)
const [command, ...args] = process.argv.slice(2)

if (command === 'install') {
  const release = releases[process.platform + '-' + process.arch]
  if (!release) throw new Error('This platform has no pinned Gortex release.')
  const [asset, digest] = release
  await mkdir(cache, { recursive: true })
  const temp = await mkdtemp(join(cache, 'download-'))
  try {
    const archive = join(temp, asset)
    const url = 'https://github.com/zzet/gortex/releases/download/' + version + '/gortex_' + asset
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) })
    if (!response.ok) throw new Error('Gortex download failed with HTTP ' + response.status)
    const bytes = Buffer.from(await response.arrayBuffer())
    if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('Gortex archive checksum mismatch.')
    await writeFile(archive, bytes)
    const extraction = spawnSync('tar', ['-xf', archive, '-C', temp, name], { stdio: 'inherit' })
    if (extraction.error || extraction.status !== 0) throw extraction.error ?? new Error('Cannot extract the Gortex binary.')
    const extracted = join(temp, name)
    await chmod(extracted, 0o755)
    // A live Windows daemon can hold its executable open. Reinstallation of identical bytes is a no-op.
    const installed = await readFile(binary).catch(error => { if (error.code !== 'ENOENT') throw error })
    if (!installed || !installed.equals(await readFile(extracted))) await rename(extracted, binary)
    console.log('Installed Gortex ' + version + ' in ' + cache)
  } finally {
    await rm(join(temp, name), { force: true })
    await rm(join(temp, asset), { force: true })
    await rmdir(temp)
  }
} else {
  const result = spawnSync(binary, command ? [command, ...args] : ['--help'], {
    cwd: root, stdio: 'inherit', env: { ...process.env, DO_NOT_TRACK: '1' }, windowsHide: true,
  })
  if (result.error?.code === 'ENOENT') throw new Error('Install the repository tool with node scripts/gortex.mjs install.')
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
