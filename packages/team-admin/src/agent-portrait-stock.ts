import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import type { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

import type { PrismaClient } from '@prisma/client'
import type { FileService, LedgerAttribution } from '@nessie/runtime'
import {
  AgentAvatarBackgroundColorSchema,
  AgentAvatarPresetSchema,
  NessieRecruitKeySchema,
  type AgentAvatarBackgroundColor,
  type AgentAvatarPreset,
  type AgentAvatarStyle,
  type NessieRecruitKey,
} from '@nessie/schemas'

/**
 * Stock portraits: a shop agent's portrait drawn once in each house style and
 * copied, free, into every team that hires or installs it in that style
 * (docs/standards/agent-portraits.md).
 *
 * Two shelves hold them. A Nessie recruit is defined in code, so its portraits
 * ship with the code under `assets/recruit-portraits/<key>/` (below). An
 * Agent Store listing is published by a team, so its portraits are drawn when
 * it is published and kept as `AgentListingPortrait` rows in the publishing
 * organisation. Custom has no stock: it is the team's own words, drawn and
 * billed per agent, except for a family helper, whose one portrait is its stock.
 */

export type StockPortrait = {
  backgroundColor: AgentAvatarBackgroundColor
  /**
   * `sha256:<hex>` of a picture that ships with the code, recorded on the
   * agent that receives a copy so a redrawn picture can replace it
   * (`refreshRecruitStockPortraits`). Null for a listing's, which is drawn once.
   */
  digest: string | null
  /** The style it was drawn in, recorded on the agent that receives a copy. */
  style: { preset: AgentAvatarPreset }
  open: (files: Pick<FileService, 'openStream'>) => Promise<{ mime: string; stream: Readable } | null>
}

/**
 * How each recruit's portraits were drawn. A work recruit was drawn once per
 * house style, on that style's tile colour, under `<preset>.webp`. A family
 * helper has one portrait, `portrait.webp`, a copy of its picture in
 * `admin/public/family/helpers/<key>-512.webp` (a test keeps the two
 * identical): every hire gets it, whatever the team's style, so none is drawn
 * and none is billed, Custom included. It is recorded as drawn in the
 * Little Nessies style, which is what it is.
 */
type RecruitPortraits =
  | { kind: 'per-style'; backgrounds: Record<AgentAvatarPreset, AgentAvatarBackgroundColor> }
  | { kind: 'one'; backgroundColor: AgentAvatarBackgroundColor; preset: AgentAvatarPreset }

const FAMILY_HELPER_PORTRAIT: RecruitPortraits = { backgroundColor: '#D5E8FA', kind: 'one', preset: 'little-nessies' }

const RECRUIT_PORTRAITS: Record<NessieRecruitKey, RecruitPortraits> = {
  'sales-director': {
    backgrounds: {
      'enchanted-desk': '#E1D8FA',
      'friendly-professionals': '#D5E8FA',
      'little-nessies': '#CDEDE7',
      'photo-professionals': '#FCE1C3',
      'retro-helpers': '#CDEDE7',
      'woodland-guides': '#D9F0D3',
    },
    kind: 'per-style',
  },
  'advertising-agent': { kind: 'one', preset: 'friendly-professionals', backgroundColor: '#D5E8FA' },
  atlas: FAMILY_HELPER_PORTRAIT,
  atom: FAMILY_HELPER_PORTRAIT,
  basil: FAMILY_HELPER_PORTRAIT,
  clip: FAMILY_HELPER_PORTRAIT,
  coach: FAMILY_HELPER_PORTRAIT,
  digit: FAMILY_HELPER_PORTRAIT,
  lingo: FAMILY_HELPER_PORTRAIT,
  sage: FAMILY_HELPER_PORTRAIT,
  tick: FAMILY_HELPER_PORTRAIT,
}

const shippedDigests = new Map<string, string>()

/** The digest of a shipped picture, read once per process: the file never changes while it runs. */
const shippedDigest = (path: string): string => {
  const known = shippedDigests.get(path)
  if (known) return known
  const digest = `sha256:${createHash('sha256').update(readFileSync(path)).digest('hex')}`
  shippedDigests.set(path, digest)
  return digest
}

/** Where a recruit's portrait file is: one per house style, or its one portrait. */
export const recruitPortraitPath = (key: NessieRecruitKey, preset: AgentAvatarPreset | null): string =>
  fileURLToPath(new URL(`../assets/recruit-portraits/${key}/${preset ?? 'portrait'}.webp`, import.meta.url))

export const recruitStockPortrait = (
  key: NessieRecruitKey,
  style: AgentAvatarStyle,
): StockPortrait | null => {
  const portraits = RECRUIT_PORTRAITS[key]
  if (portraits.kind === 'one') {
    const path = recruitPortraitPath(key, null)
    if (!existsSync(path)) return null
    return {
      backgroundColor: portraits.backgroundColor,
      digest: shippedDigest(path),
      open: async () => ({ mime: 'image/webp', stream: createReadStream(path) }),
      style: { preset: portraits.preset },
    }
  }
  if (style.preset === 'custom') return null
  const preset = style.preset
  const path = recruitPortraitPath(key, preset)
  if (!existsSync(path)) return null
  return {
    backgroundColor: portraits.backgrounds[preset],
    digest: shippedDigest(path),
    open: async () => ({ mime: 'image/webp', stream: createReadStream(path) }),
    style: { preset },
  }
}

export const listingStockPortrait = async (
  prisma: Pick<PrismaClient, 'agentListingPortrait'>,
  listingId: string,
  style: AgentAvatarStyle,
): Promise<StockPortrait | null> => {
  if (style.preset === 'custom') return null
  const preset = style.preset
  const row = await prisma.agentListingPortrait.findUnique({
    select: { attachment: { select: { id: true, organizationId: true } }, backgroundColor: true },
    where: { listingId_preset: { listingId, preset } },
  })
  const color = AgentAvatarBackgroundColorSchema.safeParse(row?.backgroundColor)
  if (!row || !color.success) return null
  const source = row.attachment
  return {
    backgroundColor: color.data,
    digest: null,
    open: async (files) => {
      const opened = await files.openStream(source.id, source.organizationId)
      return opened ? { mime: opened.attachment.mime, stream: opened.stream } : null
    },
    style: { preset },
  }
}

/**
 * The stock portrait of a recruit that ships with Nessie. Null for a key that
 * exists only on this installation: a template published here carries no
 * picture, so its hires are drawn like any new agent.
 */
export const builtInStockPortrait = (key: string, style: AgentAvatarStyle): StockPortrait | null => {
  const builtIn = NessieRecruitKeySchema.safeParse(key)
  return builtIn.success ? recruitStockPortrait(builtIn.data, style) : null
}

/**
 * The stock a live agent could take in a style: its recruit's, or the listing
 * it was installed from. Null for an agent made in its own team.
 */
export const stockPortraitForAgent = async (
  prisma: Pick<PrismaClient, 'agentListingInstall' | 'agentListingPortrait'>,
  agent: { id: string; recruitKey: string | null },
  style: AgentAvatarStyle,
): Promise<StockPortrait | null> => {
  if (agent.recruitKey) {
    return builtInStockPortrait(agent.recruitKey, style)
  }
  const install = await prisma.agentListingInstall.findUnique({
    select: { listingId: true },
    where: { agentId: agent.id },
  })
  return install ? listingStockPortrait(prisma, install.listingId, style) : null
}

/**
 * A copy of a stock portrait in the receiving team's storage: a new attachment
 * the agent owns, never the shelf's own, stored through the one file
 * chokepoint and accounted to the receiving team.
 */
export const copyStockPortrait = async (
  files: Pick<FileService, 'openStream' | 'store'>,
  stock: StockPortrait,
  /** `uploaderId` is null when the installation makes the copy itself, for nobody in particular. */
  place: { organizationId: string; teamId: string; uploaderId: string | null },
  attribution: LedgerAttribution,
): Promise<{ avatarAttachmentId: string; avatarBackgroundColor: AgentAvatarBackgroundColor } | null> => {
  const opened = await stock.open(files)
  if (!opened) return null
  const stored = await files.store({
    attribution,
    body: opened.stream,
    filename: 'agent-avatar',
    mime: opened.mime,
    organizationId: place.organizationId,
    scope: { teamId: place.teamId },
    uploaderId: place.uploaderId,
  })
  return { avatarAttachmentId: stored.attachment.id, avatarBackgroundColor: stock.backgroundColor }
}

/** The agent columns a stock copy writes. */
export const stockAvatarFields = (
  copied: { avatarAttachmentId: string; avatarBackgroundColor: AgentAvatarBackgroundColor },
  stock: StockPortrait,
) => ({
  ...copied,
  avatarOrigin: 'stock' as const,
  avatarStockDigest: stock.digest,
  avatarStyle: stock.style,
})

/** The house styles a listing has no stock portrait in yet. */
export const missingListingPresets = async (
  prisma: Pick<PrismaClient, 'agentListingPortrait'>,
  listingId: string,
): Promise<AgentAvatarPreset[]> => {
  const rows = await prisma.agentListingPortrait.findMany({ select: { preset: true }, where: { listingId } })
  const have = new Set(rows.map((row) => row.preset))
  return AgentAvatarPresetSchema.options.filter((preset) => !have.has(preset))
}
