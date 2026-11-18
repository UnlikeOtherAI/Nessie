import AdmZip from 'adm-zip'
import { AGENT_PACKAGE_MAX_AGENTS, PackagePathSchema, type AgentPackage } from '@nessie/schemas'
import { AgentPackageError, agentPackageFiles, agentPackageFromFiles } from '@nessie/team-admin'

import { readZipEntry, ZipEntryError } from '../lib/bounded-zip-entry.js'

/*
 * An agent package as a ZIP (docs/standards/agent-templates.md → "The
 * package"). The archive is only a container for the package's text files:
 * every entry is read into memory under a size limit, checked as a logical
 * path and never written to disk, and the package is then built by the same
 * function that reads its files anywhere else.
 */

/** Twelve agents with two texts of 20,000 characters each, with room for UTF-8 and ZIP metadata. */
export const AGENT_PACKAGE_ZIP_MAX_BYTES = 4 * 1024 * 1024
const TEXT_MAX_BYTES = 20_000 * 4 + 1024
const MANIFEST_MAX_BYTES = 256 * 1024
// The manifest, the README, two texts and a folder entry or two per agent, and what a desktop adds beside them.
const MAX_ENTRIES = AGENT_PACKAGE_MAX_AGENTS * 4 + 16
const decoder = new TextDecoder('utf-8', { fatal: true })

export const exportAgentPackageZip = (pkg: AgentPackage): Buffer => {
  const archive = new AdmZip()
  for (const file of agentPackageFiles(pkg)) archive.addFile(file.path, Buffer.from(file.body, 'utf8'))
  return archive.toBuffer()
}

/** What a desktop's own ZIP tool adds beside the files: never part of a package, so never read. */
const isDesktopClutter = (path: string): boolean =>
  path.startsWith('__MACOSX/') || path.split('/').some((segment) => segment === '.DS_Store' || segment === 'Thumbs.db')

/**
 * A ZIP made by compressing the package's folder has every file inside that
 * one folder. When no `package.json` is at the top and every file shares one
 * top folder, the folder is the package.
 */
const withoutWrappingFolder = (paths: readonly string[]): ((path: string) => string) => {
  if (paths.includes('package.json') || paths.length === 0) return (path) => path
  const [first] = (paths[0] as string).split('/')
  if (!first || !paths.every((path) => path.startsWith(`${first}/`))) return (path) => path
  return (path) => path.slice(first.length + 1)
}

export const importAgentPackageZip = (bytes: Buffer): AgentPackage => {
  if (bytes.length > AGENT_PACKAGE_ZIP_MAX_BYTES) throw new AgentPackageError(['The package is larger than 4 MiB.'])
  let entries: AdmZip.IZipEntry[]
  try {
    entries = new AdmZip(bytes).getEntries()
  } catch {
    throw new AgentPackageError(['This file is not a ZIP archive.'])
  }
  if (entries.length > MAX_ENTRIES) throw new AgentPackageError(['The ZIP holds more files than a package can.'])

  const kept = entries.filter((entry) => !entry.isDirectory && !isDesktopClutter(entry.entryName))
  const logical = withoutWrappingFolder(kept.map((entry) => entry.entryName))
  const files = new Map<string, string>()
  let total = 0
  try {
    for (const entry of kept) {
      const path = logical(entry.entryName)
      if (!PackagePathSchema.safeParse(path).success) {
        throw new AgentPackageError([`"${entry.entryName}" is not a path a package may hold.`])
      }
      const unixType = (entry.attr >>> 16) & 0xf000
      if (unixType !== 0 && unixType !== 0x8000) {
        throw new AgentPackageError(['Links and special files are not part of a package.'])
      }
      if (files.has(path)) throw new AgentPackageError([`"${path}" is in the ZIP twice.`])
      total += entry.header.size
      if (total > AGENT_PACKAGE_ZIP_MAX_BYTES) throw new AgentPackageError(['The package unpacks to more than 4 MiB.'])
      const limit = path === 'package.json' ? MANIFEST_MAX_BYTES : TEXT_MAX_BYTES
      files.set(path, decoder.decode(readZipEntry(entry, limit)))
    }
  } catch (error) {
    if (error instanceof AgentPackageError) throw error
    if (error instanceof ZipEntryError) throw new AgentPackageError([error.message])
    // `TextDecoder` with `fatal` throws a TypeError on bytes that are not UTF-8.
    throw new AgentPackageError(['A file in the package is not UTF-8 text.'])
  }
  return agentPackageFromFiles(files)
}
