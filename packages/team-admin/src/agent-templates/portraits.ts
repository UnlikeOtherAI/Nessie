import { Readable } from 'node:stream'

import { Prisma, type PrismaClient } from '@prisma/client'
import { AGENT_PORTRAIT_OWNER_KIND } from '@nessie/db'
import type { ModelConfig } from '@nessie/config'
import {
  attributionFromActorContext,
  type FileService,
  type LedgerAttribution,
  type LedgerIdentityService,
} from '@nessie/runtime'
import {
  AgentAvatarBackgroundColorSchema,
  AgentAvatarPresetSchema,
  AGENT_AVATAR_BACKGROUND_COLORS,
  type AgentAvatarPreset,
  type AgentAvatarStyle,
  type AgentPortraitDrawJobPayload,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  AGENT_PACKAGE_PORTRAIT_MAX_BYTES,
  AgentPackagePortraitStyleSchema,
  type AgentPackage,
  type AgentPackageImportReport,
  type AgentPackagePortraitStyle,
  type AgentTemplatePortrait,
} from '@nessie/schemas/agent-packages'

import { generateAgentAvatar, type AvatarPromptWriter } from '../agent-avatar-generation.js'
import { builtInStockPortrait, type StockPortrait } from '../agent-portrait-stock.js'
import { publishedReleaseOf, readStoredAgentPackage } from './catalogue.js'
import { AgentPackageError } from './package-files.js'

/*
 * The pictures of a template's agents (docs/standards/agent-templates.md →
 * "Pictures"). A template is a shop agent, so its pictures follow the shop's
 * rule (docs/standards/agent-portraits.md → "Free shop stock"): one per house
 * style, drawn once and copied free into every team that hires it. A package
 * brings the picture each agent had; publishing draws the styles that are
 * still missing. `own` is a picture in no house style: a hire in a team whose
 * style has none takes it rather than a billed drawing.
 */

type Db = PrismaClient | Prisma.TransactionClient

/** A picture as a package's ZIP carries it. */
export type PackagePortrait = { agentId: string; bytes: Buffer; mime: string; style: AgentPackagePortraitStyle }

const SIGNATURES: Record<string, (bytes: Buffer) => boolean> = {
  'image/jpeg': (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/png': (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (bytes) => bytes.subarray(0, 4).toString('latin1') === 'RIFF'
    && bytes.subarray(8, 12).toString('latin1') === 'WEBP',
}

/** What is wrong with the pictures a package brought, in sentences a person can act on. */
export const packagePortraitProblems = (pkg: AgentPackage, portraits: readonly PackagePortrait[]): string[] => {
  const ids = new Set(pkg.agents.map((agent) => agent.id))
  const seen = new Set<string>()
  return portraits.flatMap((portrait) => {
    const name = `agents/${portrait.agentId}/portrait/${portrait.style}`
    const problems: string[] = []
    if (!ids.has(portrait.agentId)) problems.push(`${name} is the picture of an agent that is not in the package.`)
    if (portrait.bytes.length > AGENT_PACKAGE_PORTRAIT_MAX_BYTES) problems.push(`${name} is larger than 5 MiB.`)
    if (!SIGNATURES[portrait.mime]?.(portrait.bytes)) problems.push(`${name} is not a PNG, JPEG or WebP picture.`)
    if (seen.has(name)) problems.push(`${name} is in the package twice.`)
    seen.add(name)
    return problems
  })
}

const bodyOf = (bytes: Buffer): Readable => Object.assign(Readable.from([bytes]), { truncated: false })

/**
 * Keeps the pictures a package brought, each replacing the one the template
 * had for the same agent and style, and forgets the pictures of agents the
 * package no longer has. The bytes are ordinary attachments in the uploading
 * superuser's selected team, through the one file chokepoint.
 */
export const storeTemplatePortraits = async (
  prisma: PrismaClient,
  files: FileService,
  actor: AuthorizedActionContext,
  templateId: string,
  pkg: AgentPackage,
  portraits: readonly PackagePortrait[],
): Promise<AgentPackageImportReport['portraits']> => {
  const attribution = attributionFromActorContext(actor, { systemComponent: 'agent-avatar-image' })
  const remove = async (attachmentId: string): Promise<void> => {
    const owner = await prisma.attachment.findUnique({ select: { organizationId: true }, where: { id: attachmentId } })
    if (owner) await files.delete(attachmentId, owner.organizationId, attribution).catch(() => false)
  }
  const gone = await prisma.agentPortrait.findMany({
    select: { attachmentId: true, id: true },
    where: {
      ownerKind: AGENT_PORTRAIT_OWNER_KIND.TEMPLATE,
      ownerId: templateId,
      memberKey: { notIn: pkg.agents.map((agent) => agent.id) },
    },
  })
  for (const row of gone) {
    await prisma.agentPortrait.delete({ where: { id: row.id } })
    await remove(row.attachmentId)
  }
  if (portraits.length === 0) return []
  const teamId = actor.tenant.teamId
  if (!teamId) throw new AgentPackageError(['Select a team first: the package\'s pictures are kept in your team.'])
  const stored = new Map<string, AgentPackagePortraitStyle[]>()
  for (const portrait of portraits) {
    const member = pkg.agents.find((agent) => agent.id === portrait.agentId)
    const kept = await files.store({
      attribution,
      body: bodyOf(portrait.bytes),
      filename: 'agent-avatar',
      mime: portrait.mime,
      organizationId: actor.tenant.organizationId,
      scope: { teamId },
      uploaderId: actor.actor.actorId,
    })
    const where = {
      ownerKind_ownerId_memberKey_style: {
        ownerKind: AGENT_PORTRAIT_OWNER_KIND.TEMPLATE,
        ownerId: templateId,
        memberKey: portrait.agentId,
        style: portrait.style,
      },
    }
    const before = await prisma.agentPortrait.findUnique({ select: { attachmentId: true }, where })
    const data = {
      attachmentId: kept.attachment.id, backgroundColor: member?.portraitBackground ?? null, origin: 'package',
    }
    await prisma.agentPortrait.upsert({
      create: {
        ...data,
        ownerKind: AGENT_PORTRAIT_OWNER_KIND.TEMPLATE,
        ownerId: templateId,
        memberKey: portrait.agentId,
        style: portrait.style,
      },
      update: data,
      where,
    })
    if (before) await remove(before.attachmentId)
    stored.set(portrait.agentId, [...(stored.get(portrait.agentId) ?? []), portrait.style])
  }
  return [...stored].map(([agentId, styles]) => ({ agentId, styles }))
}

const bufferOf = async (stream: Readable): Promise<Buffer> => {
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array))
  return Buffer.concat(chunks)
}

/**
 * The pictures a downloaded package carries: the ones that came in a package.
 * A picture Nessie drew for a style stays behind and is drawn again wherever
 * the package is published next, which keeps the ZIP small.
 */
export const readTemplatePortraits = async (
  prisma: PrismaClient,
  files: Pick<FileService, 'openStream'>,
  templateId: string,
  pkg: AgentPackage,
): Promise<PackagePortrait[]> => {
  const rows = await prisma.agentPortrait.findMany({
    orderBy: [{ memberKey: 'asc' }, { style: 'asc' }],
    select: { attachment: { select: { id: true, organizationId: true } }, memberKey: true, style: true },
    where: {
      ownerKind: AGENT_PORTRAIT_OWNER_KIND.TEMPLATE,
      ownerId: templateId,
      memberKey: { in: pkg.agents.map((agent) => agent.id) },
      origin: 'package',
    },
  })
  const portraits: PackagePortrait[] = []
  for (const row of rows) {
    const style = AgentPackagePortraitStyleSchema.safeParse(row.style)
    const opened = await files.openStream(row.attachment.id, row.attachment.organizationId)
    if (!style.success || !opened) continue
    portraits.push({
      agentId: row.memberKey, bytes: await bufferOf(opened.stream), mime: opened.attachment.mime, style: style.data,
    })
  }
  return portraits
}

/** Every picture a template holds, for the page that reviews it. */
export const listTemplatePortraits = async (
  db: Db,
  key: string,
  templateId: string,
): Promise<AgentTemplatePortrait[]> =>
  (await db.agentPortrait.findMany({
    orderBy: [{ memberKey: 'asc' }, { style: 'asc' }],
    select: { backgroundColor: true, id: true, memberKey: true, origin: true, style: true },
    where: { ownerKind: AGENT_PORTRAIT_OWNER_KIND.TEMPLATE, ownerId: templateId },
  })).flatMap((row) => {
    const style = AgentPackagePortraitStyleSchema.safeParse(row.style)
    return style.success ? [{
      agentId: row.memberKey,
      backgroundColor: row.backgroundColor,
      origin: row.origin === 'drawn' ? 'drawn' as const : 'package' as const,
      style: style.data,
      // The row's id is in the address, so a replaced picture is a new one and never a cached old one.
      url: `/api/agent-templates/${key}/portraits/${row.memberKey}/${style.data}?v=${row.id}`,
    }] : []
  })

/** One of a template's pictures, opened for the superuser's page. */
export const openTemplatePortrait = async (
  prisma: PrismaClient,
  files: Pick<FileService, 'openStream'>,
  input: { key: string; memberId: string; style: string },
): Promise<{ mime: string; stream: Readable } | null> => {
  const template = await prisma.agentTemplate.findUnique({
    select: { id: true },
    where: { key: input.key },
  })
  if (!template) return null
  const row = await prisma.agentPortrait.findUnique({
    select: { attachment: { select: { id: true, organizationId: true } } },
    where: {
      ownerKind_ownerId_memberKey_style: {
        ownerKind: AGENT_PORTRAIT_OWNER_KIND.TEMPLATE,
        ownerId: template.id,
        memberKey: input.memberId,
        style: input.style,
      },
    },
  })
  const opened = row ? await files.openStream(row.attachment.id, row.attachment.organizationId) : null
  return opened ? { mime: opened.attachment.mime, stream: opened.stream } : null
}

/**
 * The picture a hire of this agent receives in a team's style, free of charge:
 * the template's own in that style, else the stock that ships with Nessie for
 * a built-in lead, else the picture the agent came with. `own` says it is in
 * no house style, so a later restyle of the team leaves it alone. Null when
 * the template has none: the hire is then drawn like any new agent.
 */
export const templatePortraitFor = async (
  prisma: Pick<PrismaClient, 'agentTemplate' | 'agentPortrait'>,
  input: { isLead: boolean; key: string; memberId: string; style: AgentAvatarStyle },
): Promise<{ own: boolean; stock: StockPortrait } | null> => {
  const template = await prisma.agentTemplate.findUnique({
    select: { id: true },
    where: { key: input.key },
  })
  const rows = template
    ? await prisma.agentPortrait.findMany({
      select: { attachment: { select: { id: true, organizationId: true } }, backgroundColor: true, style: true },
      where: {
        ownerKind: AGENT_PORTRAIT_OWNER_KIND.TEMPLATE,
        ownerId: template.id,
        memberKey: input.memberId,
      },
    })
    : []
  const stockOf = (row: (typeof rows)[number], preset: AgentAvatarPreset): StockPortrait => ({
    backgroundColor: AgentAvatarBackgroundColorSchema.safeParse(row.backgroundColor).data
      ?? AGENT_AVATAR_BACKGROUND_COLORS[0],
    open: async (files) => {
      const opened = await files.openStream(row.attachment.id, row.attachment.organizationId)
      return opened ? { mime: opened.attachment.mime, stream: opened.stream } : null
    },
    style: { preset },
  })
  const inStyle = input.style.preset === 'custom' ? undefined : rows.find((row) => row.style === input.style.preset)
  if (inStyle && input.style.preset !== 'custom') return { own: false, stock: stockOf(inStyle, input.style.preset) }
  const shipped = input.isLead ? builtInStockPortrait(input.key, input.style) : null
  if (shipped) return { own: false, stock: shipped }
  const own = rows.find((row) => row.style === 'own')
  // The preset is a placeholder the caller ignores: an `own` picture is recorded as uploaded, in no style.
  return own ? { own: true, stock: stockOf(own, AgentAvatarPresetSchema.options[0]) } : null
}

/**
 * The drawings publishing still owes: every agent of the package, in every
 * house style it has no picture in. A built-in lead's shipped stock counts.
 */
export const missingTemplatePortraitTargets = async (
  db: Db,
  templateId: string,
  pkg: AgentPackage,
): Promise<AgentPortraitDrawJobPayload['target'][]> => {
  const rows = await db.agentPortrait.findMany({
    select: { memberKey: true, style: true },
    where: { ownerKind: AGENT_PORTRAIT_OWNER_KIND.TEMPLATE, ownerId: templateId },
  })
  const have = new Set(rows.map((row) => `${row.memberKey}:${row.style}`))
  return pkg.agents.flatMap((agent) => AgentAvatarPresetSchema.options.flatMap((preset) => {
    if (have.has(`${agent.id}:${preset}`)) return []
    if (agent.id === pkg.lead && builtInStockPortrait(pkg.key, { preset })) return []
    return [{ kind: 'template' as const, memberId: agent.id, preset, templateId }]
  }))
}

export type TemplatePortraitDrawDeps = {
  files: FileService
  imageRequest?: (url: URL, init: RequestInit) => Promise<Response>
  ledgerIdentity: LedgerIdentityService | null
  modelConfig: Pick<ModelConfig, 'apiKey' | 'baseUrl' | 'imagePurposeApiId'>
  prisma: PrismaClient
  writePrompt?: AvatarPromptWriter
}

/** One agent of a template drawn in one house style, from what teams are offered, and kept as its stock. */
export const drawTemplatePortrait = async (
  deps: TemplatePortraitDrawDeps,
  actor: AuthorizedActionContext,
  target: Extract<AgentPortraitDrawJobPayload['target'], { kind: 'template' }>,
  storeIn: { attribution: LedgerAttribution; organizationId: string; teamId: string },
): Promise<void> => {
  const where = {
    ownerKind_ownerId_memberKey_style: {
      ownerKind: AGENT_PORTRAIT_OWNER_KIND.TEMPLATE,
      ownerId: target.templateId,
      memberKey: target.memberId,
      style: target.preset,
    },
  }
  if (await deps.prisma.agentPortrait.findUnique({ select: { id: true }, where })) return
  const template = await deps.prisma.agentTemplate.findUnique({
    select: { draft: true, publishedReleaseId: true, releases: true }, where: { id: target.templateId },
  })
  const published = publishedReleaseOf(template)
  const pkg = template ? readStoredAgentPackage(published?.package ?? template.draft) : null
  const member = pkg?.agents.find((agent) => agent.id === target.memberId)
  if (!member) return
  const generated = await generateAgentAvatar({
    actorContext: actor,
    agent: { name: member.name, role: member.role, systemPrompt: member.instructions },
    config: deps.modelConfig,
    fileService: deps.files,
    ...(deps.imageRequest ? { imageRequest: deps.imageRequest } : {}),
    ledgerIdentity: deps.ledgerIdentity,
    storeIn,
    style: { preset: target.preset },
    ...(deps.writePrompt ? { writePrompt: deps.writePrompt } : {}),
  })
  try {
    await deps.prisma.agentPortrait.create({
      data: {
        attachmentId: generated.avatarAttachmentId,
        backgroundColor: generated.avatarBackgroundColor,
        memberKey: target.memberId,
        origin: 'drawn',
        ownerId: target.templateId,
        ownerKind: AGENT_PORTRAIT_OWNER_KIND.TEMPLATE,
        style: target.preset,
      },
    })
  } catch (error) {
    // A parallel run drew the same style first: keep theirs, drop this copy.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error
    await deps.files.delete(generated.avatarAttachmentId, storeIn.organizationId, storeIn.attribution)
  }
}
