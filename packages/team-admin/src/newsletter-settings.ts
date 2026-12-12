import type { Prisma, PrismaClient } from '@prisma/client'
import { knowledgeSpaceInTeamWhere, parseNewsletterSettings, serializeNewsletterSettings } from '@nessie/db'
import {
  NewsletterChallengeProviderSchema,
  type NewsletterChallengeProvider,
  type NewsletterFollowUp,
  type NewsletterPicturesFolder,
  type NewsletterSettings,
  type NewsletterSettingsUpdate,
} from '@nessie/schemas'

import { nextNewsletterBrand, readNewsletterBrand } from './newsletter-brand.js'
import type { NewsletterDb } from './newsletter-campaign-view.js'
import { NewsletterError, type NewsletterScope } from './newsletter-errors.js'
import { chooseNewsletterFollowUpAgent } from './newsletter-follow-up.js'

/**
 * What every newsletter of a team shares (docs/standards/newsletter.md →
 * "Pictures", "Follow-up", "Keeping the forms clean", "Designs"): who is told
 * what recipients did, the Documents folder its pictures are kept in, the
 * postal address in the footer, the managed challenge its forms may ask, and
 * the brand its designs are shown with.
 */

/** The team's managed challenge as kept: its secret by reference into the sealed store, never itself. */
export type NewsletterChallengeStored = {
  provider: NewsletterChallengeProvider
  /** Null while no secret is held: the provider is named, but nothing can be verified yet. */
  secretRef: string | null
  siteKey: string
}

/**
 * What a settings write may say about the challenge: the provider and site
 * key, and a secret already sealed (`secretRef`), or null to keep the one held
 * for the same provider.
 */
export type NewsletterChallengeWrite = {
  provider: NewsletterChallengeProvider
  secretRef: string | null
  siteKey: string
}

export type NewsletterSettingsWrite = Omit<NewsletterSettingsUpdate, 'challenge'> & {
  challenge?: NewsletterChallengeWrite | null
}

export const readNewsletterChallengeSettings = async (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'organizationId' | 'teamId'>,
): Promise<NewsletterChallengeStored | null> => {
  const team = await db.team.findFirst({
    where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
    select: { newsletterSettings: true },
  })
  const settings = parseNewsletterSettings(team?.newsletterSettings)
  const provider = NewsletterChallengeProviderSchema.safeParse(settings?.challengeProvider)
  return provider.success && settings?.challengeSiteKey
    ? { provider: provider.data, secretRef: settings.challengeSecretRef, siteKey: settings.challengeSiteKey }
    : null
}

const FOLDER_DEPTH = 64

/**
 * The folder as a person reads it, while it is still a folder of this team's
 * Documents. A folder that was deleted, or whose space left the team, is no
 * longer the team's to publish pictures from and answers nothing.
 */
export const findNewsletterPicturesFolder = async (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'organizationId' | 'teamId'>,
  folder: { pageId: string; spaceId: string },
): Promise<NewsletterPicturesFolder | null> => {
  const page = await db.knowledgePage.findFirst({
    where: {
      deletedAt: null,
      id: folder.pageId,
      kind: 'folder',
      organizationId: scope.organizationId,
      space: { is: { AND: [{ deletedAt: null }, knowledgeSpaceInTeamWhere(scope.teamId)] } },
      spaceId: folder.spaceId,
    },
    select: { parentPageId: true, space: { select: { name: true } }, title: true },
  })
  if (!page) return null
  const above: string[] = []
  let parentId = page.parentPageId
  for (let depth = 0; parentId && depth < FOLDER_DEPTH; depth += 1) {
    const parent: { parentPageId: string | null; title: string } | null = await db.knowledgePage.findFirst({
      where: { deletedAt: null, id: parentId, spaceId: folder.spaceId },
      select: { parentPageId: true, title: true },
    })
    if (!parent) break
    above.unshift(parent.title)
    parentId = parent.parentPageId
  }
  return {
    name: page.title,
    pageId: folder.pageId,
    path: [page.space.name, ...above].join(' / '),
    spaceId: folder.spaceId,
  }
}

/** The folder the team chose, or nothing when it chose none or the one it chose is gone. */
export const readNewsletterPicturesFolder = async (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'organizationId' | 'teamId'>,
): Promise<NewsletterPicturesFolder | null> => {
  const team = await db.team.findFirst({
    where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
    select: { newsletterSettings: true },
  })
  const settings = parseNewsletterSettings(team?.newsletterSettings)
  return settings?.picturesFolderPageId && settings.picturesSpaceId
    ? findNewsletterPicturesFolder(db, scope, {
        pageId: settings.picturesFolderPageId, spaceId: settings.picturesSpaceId,
      })
    : null
}

/** Who follows up for the team, and for the lists asked about (every list of the team when none is named). */
export const readNewsletterFollowUp = async (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'organizationId' | 'teamId'>,
  listId?: string | null,
): Promise<NewsletterFollowUp> => {
  const [team, lists] = await Promise.all([
    db.team.findFirst({
      where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
      select: { newsletterDefaultAgentId: true },
    }),
    listId === null ? [] : db.commsContactList.findMany({
      where: {
        organizationId: scope.organizationId,
        teamId: scope.teamId,
        defaultAgentId: { not: null },
        ...(listId ? { id: listId } : {}),
      },
      select: { id: true, defaultAgentId: true },
    }),
  ])
  return {
    byList: Object.fromEntries(lists.flatMap((row) => row.defaultAgentId ? [[row.id, row.defaultAgentId]] : [])),
    defaultAgentId: team?.newsletterDefaultAgentId ?? null,
  }
}

export const readNewsletterSettings = async (db: NewsletterDb, scope: NewsletterScope): Promise<NewsletterSettings> => {
  const [team, followUp, picturesFolder, challenge] = await Promise.all([
    db.team.findFirst({
      where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
      select: { newsletterSettings: true },
    }),
    readNewsletterFollowUp(db, scope),
    readNewsletterPicturesFolder(db, scope),
    readNewsletterChallengeSettings(db, scope),
  ])
  const settings = parseNewsletterSettings(team?.newsletterSettings)
  return {
    brand: await readNewsletterBrand(db, scope, settings?.brand),
    challenge: challenge
      ? { provider: challenge.provider, secretSet: challenge.secretRef !== null, siteKey: challenge.siteKey }
      : null,
    followUp,
    picturesFolder,
    postalAddress: settings?.postalAddress ?? '',
  }
}

/**
 * A secret is held only for the provider it was given for: a new one replaces
 * it, and removing the provider drops both. Another provider comes with its
 * own secret: without one it is refused, so the held secret is never erased
 * while forms ask for a challenge it would answer. A dropped secret is erased
 * from the sealed store in the same transaction.
 */
const challengeChanges = async (
  tx: Prisma.TransactionClient,
  current: { challengeProvider: string | null; challengeSecretRef: string | null } | null,
  challenge: NewsletterChallengeWrite | null | undefined,
) => {
  if (challenge === undefined) return {}
  // Another provider without its secret would erase the held one while the team's forms still ask for a challenge.
  if (challenge && !challenge.secretRef && current?.challengeSecretRef
    && challenge.provider !== current.challengeProvider) {
    throw new NewsletterError('NEWSLETTER_CHALLENGE_NOT_CONFIGURED', 'Another challenge provider needs its own '
      + 'secret, entered with it in Newsletter settings; the current provider stays until then. Pass null to '
      + 'remove protection instead.')
  }
  const kept = challenge && !challenge.secretRef && challenge.provider === current?.challengeProvider
    ? current.challengeSecretRef : null
  const secretRef = challenge?.secretRef ?? kept
  if (current?.challengeSecretRef && current.challengeSecretRef !== secretRef) {
    await tx.mcpOAuthSecret.deleteMany({ where: { ref: current.challengeSecretRef } })
  }
  return {
    challengeProvider: challenge?.provider ?? null,
    challengeSecretRef: challenge ? secretRef : null,
    challengeSiteKey: challenge?.siteKey ?? null,
  }
}

export const updateNewsletterSettings = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  patch: NewsletterSettingsWrite,
): Promise<NewsletterSettings> => {
  await prisma.$transaction(async (tx) => {
    const teamRow = await tx.team.findFirst({
      where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
      select: { newsletterDefaultAgentId: true, newsletterSettings: true },
    })
    const existing = parseNewsletterSettings(teamRow?.newsletterSettings)
    const current = existing
      ? {
          brand: existing.brand,
          challengeProvider: existing.challengeProvider,
          challengeSecretRef: existing.challengeSecretRef,
          defaultAgentId: teamRow?.newsletterDefaultAgentId ?? null,
        }
      : {
          brand: {},
          challengeProvider: null,
          challengeSecretRef: null,
          defaultAgentId: teamRow?.newsletterDefaultAgentId ?? null,
        }
    if (patch.defaultAgentId && patch.defaultAgentId !== current.defaultAgentId) {
      await chooseNewsletterFollowUpAgent(tx, scope, patch.defaultAgentId)
    }
    if (patch.picturesFolder && !await findNewsletterPicturesFolder(tx, scope, patch.picturesFolder)) {
      throw new NewsletterError('NEWSLETTER_PICTURES_FOLDER_NOT_FOUND', 'Folder not found')
    }
    // With no provider left, the team's forms — signup and contact alike — stop asking for one.
    if (patch.challenge === null) {
      const asking = { organizationId: scope.organizationId, teamId: scope.teamId, challenge: true }
      await tx.newsletterSignupForm.updateMany({ where: asking, data: { challenge: false } })
      await tx.contactForm.updateMany({ where: asking, data: { challenge: false } })
    }
    const now = new Date()
    const challengePatch = await challengeChanges(tx, current, patch.challenge)
    const nextSettings = {
      picturesSpaceId: patch.picturesFolder !== undefined ? (patch.picturesFolder?.spaceId ?? null) : (existing?.picturesSpaceId ?? null),
      picturesFolderPageId: patch.picturesFolder !== undefined ? (patch.picturesFolder?.pageId ?? null) : (existing?.picturesFolderPageId ?? null),
      postalAddress: patch.postalAddress !== undefined ? patch.postalAddress : (existing?.postalAddress ?? ''),
      challengeProvider: 'challengeProvider' in challengePatch ? (challengePatch.challengeProvider ?? null) : (existing?.challengeProvider ?? null),
      challengeSiteKey: 'challengeSiteKey' in challengePatch ? (challengePatch.challengeSiteKey ?? null) : (existing?.challengeSiteKey ?? null),
      challengeSecretRef: 'challengeSecretRef' in challengePatch ? (challengePatch.challengeSecretRef ?? null) : (existing?.challengeSecretRef ?? null),
      brand: existing?.brand ?? ({} as Prisma.JsonValue),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    await tx.team.update({
      where: { id: scope.teamId },
      data: {
        ...(patch.defaultAgentId !== undefined ? { newsletterDefaultAgentId: patch.defaultAgentId } : {}),
        newsletterSettings: serializeNewsletterSettings(nextSettings),
      },
    })
    // The brand's pictures are the folder's as this write leaves it, so they are checked after it is written.
    if (patch.brand) {
      const brand = await nextNewsletterBrand(tx, scope, current.brand, patch.brand)
      await tx.team.update({
        where: { id: scope.teamId },
        data: {
          newsletterSettings: serializeNewsletterSettings({
            ...nextSettings,
            brand: brand as unknown as Prisma.JsonValue,
            updatedAt: new Date(),
          }),
        },
      })
    }
  })
  return readNewsletterSettings(prisma, scope)
}

/** Who follows up on one list's campaigns; nobody returns it to the team's default. */
export const setNewsletterListAgent = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  listId: string,
  agentId: string | null,
): Promise<NewsletterSettings> => {
  await prisma.$transaction(async (tx) => {
    const list = await tx.commsContactList.findFirst({
      where: { id: listId, organizationId: scope.organizationId, teamId: scope.teamId },
      select: { id: true, defaultAgentId: true },
    })
    if (!list) throw new NewsletterError('NEWSLETTER_LIST_NOT_FOUND', 'Contact list not found')
    if (!agentId) {
      await tx.commsContactList.update({ where: { id: list.id }, data: { defaultAgentId: null } })
      return
    }
    if (agentId !== list.defaultAgentId) await chooseNewsletterFollowUpAgent(tx, scope, agentId)
    await tx.commsContactList.update({ where: { id: list.id }, data: { defaultAgentId: agentId } })
  })
  return readNewsletterSettings(prisma, scope)
}
