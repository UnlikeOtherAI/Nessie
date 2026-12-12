import AdmZip from 'adm-zip'
import { PackagePathSchema } from '@nessie/schemas'
import {
  AGENT_PACKAGE_PORTRAIT_MAX_BYTES,
  AGENT_PACKAGE_SKILL_DOCUMENT_MAX_CHARS,
  AGENT_PACKAGE_TEXT_MAX_CHARS,
  AGENT_PACKAGE_ZIP_MAX_BYTES,
} from '@nessie/schemas/agent-packages'
import {
  AGENT_PACKAGE_MANIFEST,
  AgentPackageError,
  agentPackageFiles,
  agentPackageFromFiles,
  isInPortraitFolder,
  isSkillFile,
  parsePortraitPath,
  portraitPath,
  skillFiles,
  skillsFromFiles,
  type AgentPackageArchive,
  type PackagePortrait,
} from '@nessie/team-admin'

import { readZipEntry, ZipEntryError } from '../lib/bounded-zip-entry.js'

/*
 * An agent package as a ZIP (docs/standards/agent-templates.md → "As files
 * and as a ZIP"). The archive is only a container: the package's text files,
 * the files of the skills its agents use, and each agent's pictures. Every
 * entry is read into memory under a size limit, checked as a logical path and
 * never written to disk, and each kind is then built by the function that
 * reads its files anywhere else.
 */

export { AGENT_PACKAGE_ZIP_MAX_BYTES }
/** UTF-8 is at most four bytes a character. */
const TEXT_MAX_BYTES = AGENT_PACKAGE_TEXT_MAX_CHARS * 4
const SKILL_FILE_MAX_BYTES = AGENT_PACKAGE_SKILL_DOCUMENT_MAX_CHARS * 4
const PACKAGE_FILE_MAX_BYTES = 512 * 1024
const MANIFEST_MAX_BYTES = 2 * 1024 * 1024
// Twelve agents with their documents, checklists and pictures, forty skills, and what a desktop adds beside them.
const MAX_ENTRIES = 6000
const decoder = new TextDecoder('utf-8', { fatal: true })

export const exportAgentPackageZip = (input: AgentPackageArchive): Buffer => {
  const archive = new AdmZip()
  const texts = [...agentPackageFiles(input.package), ...input.skills.flatMap(skillFiles)]
  for (const file of texts) archive.addFile(file.path, Buffer.from(file.body, 'utf8'))
  for (const portrait of input.portraits) {
    const path = portraitPath(portrait.agentId, portrait.style, portrait.mime)
    if (path) archive.addFile(path, portrait.bytes)
  }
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
  if (paths.includes(AGENT_PACKAGE_MANIFEST) || paths.length === 0) return (path) => path
  const [first] = (paths[0] as string).split('/')
  if (!first || !paths.every((path) => path.startsWith(`${first}/`))) return (path) => path
  return (path) => path.slice(first.length + 1)
}

export const importAgentPackageZip = (bytes: Buffer): AgentPackageArchive => {
  if (bytes.length > AGENT_PACKAGE_ZIP_MAX_BYTES) throw new AgentPackageError(['The package is larger than 64 MiB.'])
  let entries: AdmZip.IZipEntry[]
  try {
    entries = new AdmZip(bytes).getEntries()
  } catch {
    throw new AgentPackageError(['This file is not a ZIP archive.'])
  }
  if (entries.length > MAX_ENTRIES) throw new AgentPackageError(['The ZIP holds more files than a package can.'])

  const kept = entries.filter((entry) => !entry.isDirectory && !isDesktopClutter(entry.entryName))
  const logical = withoutWrappingFolder(kept.map((entry) => entry.entryName))
  const packageFiles = new Map<string, string>()
  const skillTexts = new Map<string, string>()
  const portraits: PackagePortrait[] = []
  const seen = new Set<string>()
  let textBytes = 0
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
      if (seen.has(path)) throw new AgentPackageError([`"${path}" is in the ZIP twice.`])
      seen.add(path)
      total += entry.header.size
      if (total > AGENT_PACKAGE_ZIP_MAX_BYTES) throw new AgentPackageError(['The package unpacks to more than 64 MiB.'])
      const picture = parsePortraitPath(path)
      if (picture) {
        portraits.push({ ...picture, bytes: readZipEntry(entry, AGENT_PACKAGE_PORTRAIT_MAX_BYTES) })
        continue
      }
      if (isInPortraitFolder(path)) {
        throw new AgentPackageError([`"${path}" is not a picture a package holds. Name it after a portrait style, `
          + 'or "own", as a PNG, JPEG or WebP file.'])
      }
      const beside = isSkillFile(path)
      const limit = path === AGENT_PACKAGE_MANIFEST ? MANIFEST_MAX_BYTES
        : beside ? SKILL_FILE_MAX_BYTES : PACKAGE_FILE_MAX_BYTES
      const text = decoder.decode(readZipEntry(entry, limit))
      textBytes += entry.header.size
      if (textBytes > TEXT_MAX_BYTES) throw new AgentPackageError(['The package holds more text than a package can.'])
      ;(beside ? skillTexts : packageFiles).set(path, text)
    }
  } catch (error) {
    if (error instanceof AgentPackageError) throw error
    if (error instanceof ZipEntryError) throw new AgentPackageError([error.message])
    // `TextDecoder` with `fatal` throws a TypeError on bytes that are not UTF-8.
    throw new AgentPackageError(['A file in the package is not UTF-8 text.'])
  }
  return { package: agentPackageFromFiles(packageFiles), portraits, skills: skillsFromFiles(skillTexts) }
}
