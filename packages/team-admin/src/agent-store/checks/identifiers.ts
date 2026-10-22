import type { PrismaClient } from '@prisma/client'

import { organizationTeamsWhere } from '../../organization-teams.js'
import { resolveUoaOrgAddress } from '../../uoa-org-provisioning.js'
import { rosterSettings } from '../../uoa-org-request.js'
import { foldForMatching, foldTextForMatching, originalSpan } from './text-fold.js'

/**
 * The private-identifier inventory (docs/plans/2026-10-05-agent-store/
 * 02-preparation-and-checks.md → "2 — The private-identifier inventory"): the
 * strings that identify one organisation and its people, read from structured
 * sources — never from the text being checked — and held only for one run of
 * the prepare job.
 *
 * Matching is a comparison of identifiers taken from structured sources, the
 * one thing deterministic code may do with content (AGENTS.md → "Natural-
 * language intent is model-judged"): case-insensitive, on NFC-normalised text,
 * at word boundaries, reporting a place. Whether text still *describes*
 * someone without naming them is the judge's `private.described`, never this.
 *
 * - `exact` (`private.identifier`): every member's full display name and e-mail
 *   address; the organisation's name and its tenant host label; every agent
 *   mailbox address; every connected mailbox's address and domain; team,
 *   project and channel names of two or more words; Clients business names and
 *   addresses.
 * - `possible` (`private.possible`): each given and family name on its own
 *   (four letters or more); one-word team, project and channel names; the
 *   names of the organisation's other agents.
 */

export type PrivateIdentifierClass = 'exact' | 'possible'

export type PrivateIdentifier = {
  /** As the source holds it; what a finding names as its match. */
  text: string
  /** Folded for comparison (`foldForMatching`). */
  folded: string
  class: PrivateIdentifierClass
}

export type PrivateIdentifierInventory = {
  readonly entries: readonly PrivateIdentifier[]
  /** True when the cap left identifiers out. Reported by the job, never silent. */
  readonly capped: boolean
  /** How many identifiers the cap left out; possible ones go before exact ones. */
  readonly omitted: number
  /** Entries by their first folded word, built once so each item is one pass over its words. */
  readonly byFirstWord: ReadonlyMap<string, readonly PrivateIdentifier[]>
  /** Entries that do not start with a word character, compared by search. */
  readonly unanchored: readonly PrivateIdentifier[]
}

export const PRIVATE_IDENTIFIER_CAP = 20_000

/** Shorter than this, an identifier would match half the words of any text. */
const MIN_WORD_CHARACTERS = 3
/** "Each given and family name on its own (four letters or more)." */
const MIN_NAME_PART_LETTERS = 4

export type PrivateIdentifierSources = {
  members: ReadonlyArray<{ displayName: string | null; email: string | null }>
  organizationName: string | null
  /** The organisation's tenant DNS label, which UOA owns; null without one. */
  organizationHostLabel: string | null
  agentMailboxAddresses: readonly string[]
  connectedMailboxAddresses: readonly string[]
  teamNames: readonly string[]
  projectNames: readonly string[]
  channelNames: readonly string[]
  /** Clients channels' business names (`CommsEndpoint.label`). */
  clientsBusinessNames: readonly string[]
  /** Clients channels' addresses, where an address is one (`CommsEndpoint.address`). */
  clientsAddresses: readonly string[]
  /** Every agent of the organisation but the one being published, and Nessie's built-in ones. */
  otherAgentNames: readonly string[]
}

const WORD_CHARACTER = /[\p{L}\p{N}\p{M}_]/u
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/gu
const LETTER = /\p{L}/gu

const wordCharacterCount = (text: string): number => text.match(LETTER_OR_DIGIT)?.length ?? 0
const letterCount = (text: string): number => text.match(LETTER)?.length ?? 0
const words = (text: string): string[] => text.trim().split(/\s+/u).filter((word) => word !== '')
const domainOf = (address: string): string | null => {
  const at = address.lastIndexOf('@')
  return at === -1 ? null : address.slice(at + 1)
}
/** A name part without the punctuation around it: "(Jana)" and "Novák," are "Jana" and "Novák". */
const bareWord = (word: string): string =>
  word.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}]+$/u, '')

const isWordCodeUnitAt = (text: string, index: number): boolean => {
  if (index < 0 || index >= text.length) return false
  const unit = text.charCodeAt(index)
  // A low surrogate belongs to the code point that starts one unit earlier.
  const at = unit >= 0xdc00 && unit <= 0xdfff && index > 0 ? index - 1 : index
  return WORD_CHARACTER.test(String.fromCodePoint(text.codePointAt(at) ?? 0))
}

const firstWord = (folded: string): string => {
  let end = 0
  while (end < folded.length && isWordCodeUnitAt(folded, end)) end += 1
  return folded.slice(0, end)
}

/**
 * The inventory from what was read: classified, de-duplicated (an identifier
 * that is both keeps `exact`), and capped — every `exact` one before any
 * `possible` one, so a cap never costs a full name or an address first.
 */
export const privateIdentifierInventory = (
  sources: PrivateIdentifierSources,
  cap: number = PRIVATE_IDENTIFIER_CAP,
): PrivateIdentifierInventory => {
  const exact: string[] = []
  const possible: string[] = []
  const placeNames = [...sources.teamNames, ...sources.projectNames, ...sources.channelNames]

  for (const member of sources.members) {
    const name = member.displayName?.trim() ?? ''
    if (name !== '') exact.push(name)
    const parts = words(name).map(bareWord)
    if (parts.length > 1) possible.push(...parts.filter((part) => letterCount(part) >= MIN_NAME_PART_LETTERS))
    if (member.email) exact.push(member.email.trim().toLowerCase())
  }
  if (sources.organizationName) exact.push(sources.organizationName)
  if (sources.organizationHostLabel) exact.push(sources.organizationHostLabel)
  exact.push(...sources.agentMailboxAddresses)
  for (const address of sources.connectedMailboxAddresses) {
    exact.push(address)
    const domain = domainOf(address)
    if (domain) exact.push(domain)
  }
  for (const name of placeNames) (words(name).length > 1 ? exact : possible).push(name)
  exact.push(...sources.clientsBusinessNames, ...sources.clientsAddresses.filter((address) => address.includes('@')))
  possible.push(...sources.otherAgentNames)

  const byFolded = new Map<string, PrivateIdentifier>()
  const admit = (text: string, identifierClass: PrivateIdentifierClass): void => {
    const trimmed = text.trim()
    const folded = foldForMatching(trimmed)
    if (wordCharacterCount(folded) < MIN_WORD_CHARACTERS) return
    if (identifierClass === 'possible' && byFolded.has(folded)) return
    if (identifierClass === 'exact' && byFolded.get(folded)?.class === 'exact') return
    byFolded.set(folded, { class: identifierClass, folded, text: trimmed })
  }
  for (const text of exact) admit(text, 'exact')
  for (const text of possible) admit(text, 'possible')

  const ranked = [...byFolded.values()].sort((left, right) =>
    (left.class === right.class ? 0 : left.class === 'exact' ? -1 : 1))
  const entries = ranked.slice(0, cap)
  const byFirstWord = new Map<string, PrivateIdentifier[]>()
  const unanchored: PrivateIdentifier[] = []
  for (const entry of entries) {
    const key = firstWord(entry.folded)
    if (key === '') {
      unanchored.push(entry)
      continue
    }
    const bucket = byFirstWord.get(key)
    if (bucket) bucket.push(entry)
    else byFirstWord.set(key, [entry])
  }
  return { byFirstWord, capped: ranked.length > cap, entries, omitted: Math.max(0, ranked.length - cap), unanchored }
}

export type IdentifierMatch = {
  /** UTF-16 offsets into the text that was searched. */
  start: number
  end: number
  identifier: PrivateIdentifier
}

const CLASS_RANK: Record<PrivateIdentifierClass, number> = { exact: 2, possible: 1 }

const endsAtBoundary = (folded: string, entry: PrivateIdentifier, end: number): boolean =>
  !isWordCodeUnitAt(entry.folded, entry.folded.length - 1) || !isWordCodeUnitAt(folded, end)

const startsAtBoundary = (folded: string, entry: PrivateIdentifier, start: number): boolean =>
  !isWordCodeUnitAt(entry.folded, 0) || !isWordCodeUnitAt(folded, start - 1)

/**
 * Every inventory entry in `text`, as a whole word or words. A match inside
 * another match of the same or a stronger class is left out: "Nováková" is
 * not reported again inside "Jana Nováková".
 */
export const matchIdentifiers = (text: string, inventory: PrivateIdentifierInventory): IdentifierMatch[] => {
  const folded = foldTextForMatching(text)
  const haystack = folded.text
  const found: Array<{ start: number; end: number; identifier: PrivateIdentifier }> = []
  const consider = (entry: PrivateIdentifier, start: number): void => {
    const end = start + entry.folded.length
    if (!haystack.startsWith(entry.folded, start)) return
    if (!startsAtBoundary(haystack, entry, start) || !endsAtBoundary(haystack, entry, end)) return
    found.push({ end, identifier: entry, start })
  }

  let index = 0
  while (index < haystack.length) {
    if (!isWordCodeUnitAt(haystack, index) || isWordCodeUnitAt(haystack, index - 1)) {
      index += 1
      continue
    }
    let end = index
    while (end < haystack.length && isWordCodeUnitAt(haystack, end)) end += 1
    for (const entry of inventory.byFirstWord.get(haystack.slice(index, end)) ?? []) consider(entry, index)
    index = end
  }
  for (const entry of inventory.unanchored) {
    for (let at = haystack.indexOf(entry.folded); at !== -1; at = haystack.indexOf(entry.folded, at + 1)) {
      consider(entry, at)
    }
  }

  found.sort((left, right) => left.start - right.start || right.end - left.end)
  const kept: typeof found = []
  for (const candidate of found) {
    const covered = kept.some((held) =>
      held.start <= candidate.start && held.end >= candidate.end
      && CLASS_RANK[held.identifier.class] >= CLASS_RANK[candidate.identifier.class])
    if (!covered) kept.push(candidate)
  }
  return kept.map((match) => ({ ...originalSpan(folded, match.start, match.end), identifier: match.identifier }))
}

/**
 * The organisation's tenant host label, read from UOA, which owns it — Nessie
 * stores no slug (docs/standards/team-hosts.md). Null where this deployment
 * has no UOA, the organisation is not bound to one, or UOA does not know it.
 * An unreachable UOA throws: an inventory missing the label would let the
 * organisation's own address through unflagged.
 */
export const readUoaOrganizationHostLabel = async (
  organization: { externalOrgId: string | null },
): Promise<string | null> => {
  if (!organization.externalOrgId || !rosterSettings()) return null
  const address = await resolveUoaOrgAddress({ orgId: organization.externalOrgId })
  return address?.orgSlug ?? null
}

export type CanonicalPrivateIdentifiers = {
  members: PrivateIdentifierSources['members']; organizationName: string | null;
  teamNames: readonly string[]; organizationHostLabel: string | null
}
export type PrivateIdentifierInventoryDeps = {
  /** Original publisher proof, supplied by the owning API/worker composition. No reviewer substitution. */
  readCanonicalIdentity?: (input: {organizationId:string;externalOrgId:string;sourceAgentId:string|null})
    => Promise<CanonicalPrivateIdentifiers>
  readOrganizationHostLabel: (organization: { externalOrgId: string | null }) => Promise<string | null>
}

/** The inventory for one organisation, read now and never stored. */
export const buildPrivateIdentifierInventory = async (
  prisma: PrismaClient,
  input: { organizationId: string; sourceAgentId: string | null },
  deps: PrivateIdentifierInventoryDeps,
): Promise<PrivateIdentifierInventory> => {
  const { organizationId } = input
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { externalOrgId: true, name: true },
  })
  if (!organization) throw new Error(`Organisation ${organizationId} is gone; its identifiers cannot be read`)
  const canonical = organization.externalOrgId ? await (() => {
    if (!deps.readCanonicalIdentity) throw new Error('UOA_PRIVATE_IDENTIFIER_IDENTITY_REQUIRED')
    return deps.readCanonicalIdentity({organizationId,externalOrgId:organization.externalOrgId,
      sourceAgentId:input.sourceAgentId})
  })() : null
  const [members, teams, projects, channels, agents, mailboxes, connections, endpoints, hostLabel] = await Promise.all([
    canonical ? Promise.resolve(canonical.members.map(user=>({user}))) : prisma.organizationMember.findMany({
      where: { organizationId,user:{uoaSub:null} },
      select: { user: { select: { displayName: true, email: true } } },
    }),
    canonical ? Promise.resolve(canonical.teamNames.map(name=>({name})))
      : prisma.team.findMany({where:{...organizationTeamsWhere(organizationId),externalTeamId:null},
        select:{name:true}}),
    prisma.project.findMany({ where: { organizationId }, select: { name: true } }),
    prisma.channel.findMany({ where: { organizationId, type: 'standard' }, select: { label: true } }),
    prisma.agent.findMany({
      where: {
        organizationId,
        systemManaged: false,
        ...(input.sourceAgentId ? { id: { not: input.sourceAgentId } } : {}),
      },
      select: { name: true },
    }),
    prisma.agentMailbox.findMany({ where: { organizationId }, select: { address: true } }),
    prisma.mailboxConnection.findMany({ where: { organizationId }, select: { address: true } }),
    prisma.commsEndpoint.findMany({ where: { organizationId }, select: { address: true, label: true } }),
    canonical ? Promise.resolve(canonical.organizationHostLabel)
      : deps.readOrganizationHostLabel({ externalOrgId: organization.externalOrgId }),
  ])
  return privateIdentifierInventory({
    agentMailboxAddresses: mailboxes.map((mailbox) => mailbox.address),
    channelNames: channels.map((channel) => channel.label),
    clientsAddresses: endpoints.map((endpoint) => endpoint.address),
    clientsBusinessNames: endpoints.map((endpoint) => endpoint.label),
    connectedMailboxAddresses: connections.map((connection) => connection.address),
    members: members.map((member) => member.user),
    organizationHostLabel: hostLabel,
    organizationName: canonical ? canonical.organizationName : organization.name,
    otherAgentNames: agents.map((agent) => agent.name),
    projectNames: projects.map((project) => project.name),
    teamNames: teams.flatMap(team=>team.name?[team.name]:[]),
  })
}
