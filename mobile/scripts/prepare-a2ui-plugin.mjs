import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** An EAS macOS worker is ephemeral. Approve only the generator from the same
 * exact revision CocoaPods gives Xcode. Local Xcode keeps its normal trust UI. */
export async function preparePlugin(directory) {
  const { plugin } = JSON.parse(await readFile(new URL('../modules/nessie-chat/a2ui-package.json', import.meta.url), 'utf8'))
  const file = join(directory, 'plugins.json')
  await mkdir(directory, { recursive: true })
  let entries
  try { entries = JSON.parse(await readFile(file, 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw error; entries = [] }
  if (!Array.isArray(entries)) throw new Error('Unrecognized SwiftPM plug-in trust file')
  if (entries.some(entry => entry.packageIdentity === plugin.packageIdentity
    && entry.targetName === plugin.targetName && entry.fingerprint === plugin.fingerprint)) return
  const temporary = file + '.' + process.pid
  await writeFile(temporary, JSON.stringify([...entries, plugin], null, 2), { mode: 0o600 })
  await rename(temporary, file)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
  && process.env.EAS_BUILD_PLATFORM === 'ios' && process.env.EAS_BUILD_RUNNER === 'eas-build') {
  await preparePlugin(join(homedir(), 'Library', 'org.swift.swiftpm', 'security'))
}
