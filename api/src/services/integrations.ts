import { integratedProductReadQuery, type ProductReadScope } from './integration-product-query.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { DEEP_CRM_PRODUCT_SLUG, type IntegratedProductResponse } from '@nessie/schemas'
import { syncExternalOrganizationNames } from './external-organization.js'
import { syncExternalTeamNames } from './team-target.js'
import {
  resolveExternalTeamSelection,
  type ExternalAuthTeam,
} from './identity-display.js'
import {
  mapProductRow,
  type IntegratedProductRow,
  type ProductTeamEnablementRow,
} from './integration-product-rows.js'
import { rememberUoaTeamDirectory } from './uoa-directory-cache.js'
import type { UoaTeamDirectory } from './uoa-session.js'
import { syncTeamInviteAlerts } from './team-invite-alerts.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS } from './user-session-lock.js'

type ProductOwner = ProductReadScope

type UoaProductAccountLinkSyncInput = ProductOwner & {
  email: string
  externalSubject: string | undefined
  uoaTokenVersion: number | undefined
  team: ExternalAuthTeam | undefined
  teamDirectory?: UoaTeamDirectory
}

type ProductSlugRow = {
  slug: string
}

const FIRST_PARTY_PLUGIN_MANIFEST_PREFIX = 'first-party/'

const uoaLinkMetadata = (
  team?: ExternalAuthTeam,
): Prisma.InputJsonObject => {
  const metadata = {
    provider: 'uoa',
    teamIds: team?.teamIds ?? [],
    teamRoles: team?.teamRoles ?? {},
  }
  return {
    ...metadata,
    ...(team?.orgRole ? { orgRole: team.orgRole } : {}),
  }
}

export const syncUoaProductAccountLinks = async (
  prisma: PrismaClient,
  input: UoaProductAccountLinkSyncInput,
): Promise<void> => {
  if (
    !input.externalSubject
    || input.uoaTokenVersion === undefined
    || !Number.isSafeInteger(input.uoaTokenVersion)
    || input.uoaTokenVersion < 0
  ) {
    throw new Error('UnlikeOtherAI account-link sync requires an exact credential epoch.')
  }
  const products = await prisma.$queryRaw<ProductSlugRow[]>(Prisma.sql`
    SELECT "slug"
    FROM "integrated_products"
    WHERE "plugin_manifest_ref" LIKE ${`${FIRST_PARTY_PLUGIN_MANIFEST_PREFIX}%`}
      AND "auth_mode"::text IN ('uoa_sso', 'oauth_mcp', 'local_mcp')
    ORDER BY "slug" ASC
  `)
  if (!products.some((product) => product.slug === 'nessie')) {
    throw new Error(
      'The first-party Nessie account-link product is not provisioned.',
    )
  }

  const now = new Date()
  const metadata = uoaLinkMetadata(input.team)
  const externalAccountId = input.externalSubject
  const {
    organizationId: activeOrgId,
    teamId: activeTeamId,
  } = resolveExternalTeamSelection(input.team)
  const metadataJson = JSON.stringify(metadata)
  const uoaSub = input.externalSubject

  await prisma.$transaction(async (tx) => {
    for (const product of products) {
      const updated = await tx.$executeRaw(Prisma.sql`
        INSERT INTO "product_account_links" (
          "id",
          "organization_id",
          "user_id",
          "product_slug",
          "uoa_sub",
          "uoa_token_version",
          "external_account_id",
          "active_org_id",
          "active_team_id",
          "status",
          "last_verified_at",
          "metadata_json",
          "created_at",
          "updated_at"
        )
        VALUES (
          gen_random_uuid(),
          CAST(${input.organizationId} AS uuid),
          CAST(${input.userId} AS uuid),
          ${product.slug},
          ${uoaSub},
          ${input.uoaTokenVersion ?? null},
          ${externalAccountId},
          ${activeOrgId},
          ${activeTeamId},
          'linked'::"ProductAccountLinkStatus",
          ${now},
          CAST(${metadataJson} AS jsonb),
          CURRENT_TIMESTAMP,
          CURRENT_TIMESTAMP
        )
        ON CONFLICT ("organization_id", "user_id", "product_slug") DO UPDATE SET
          "uoa_sub" = EXCLUDED."uoa_sub",
          "uoa_token_version" = EXCLUDED."uoa_token_version",
          "external_account_id" = EXCLUDED."external_account_id",
          "active_org_id" = EXCLUDED."active_org_id",
          "active_team_id" = EXCLUDED."active_team_id",
          "status" = EXCLUDED."status",
          "last_verified_at" = EXCLUDED."last_verified_at",
          -- Merge rather than replace so unrelated per-product metadata written
          -- elsewhere (integration link state) survives a login.
          "metadata_json" = "product_account_links"."metadata_json" || EXCLUDED."metadata_json",
          "updated_at" = CURRENT_TIMESTAMP
        WHERE (
          "product_account_links"."uoa_sub" IS NULL
          OR "product_account_links"."uoa_sub" = EXCLUDED."uoa_sub"
        )
          AND (
            "product_account_links"."uoa_token_version" IS NULL
            OR "product_account_links"."uoa_token_version"
              <= EXCLUDED."uoa_token_version"
          )
      `)
      if (updated !== 1) {
        throw new Error(
          'UnlikeOtherAI account-link state advanced while this login was completing.',
        )
      }
    }
  }, AUTH_LOCK_TRANSACTION_OPTIONS)

  // The directory UOA returned with this login is display-only, UOA-owned data:
  // it goes to the bounded in-memory cache, never into the link row.
  rememberUoaTeamDirectory(input.userId, input.teamDirectory)
  // Same rule as every other reconciliation site: an answer that did not state
  // its invitations must not delete the ones already on the bell.
  const pendingInvites = input.teamDirectory?.pendingInvites
  if (pendingInvites) {
    try {
      await syncTeamInviteAlerts(prisma, {
        organizationId: input.organizationId,
        pendingInvites,
        userId: input.userId,
      })
    } catch (error) {
      console.warn('[uoa] team invitation alert sync failed after login', error)
    }
  }
  // `Organization.name` is a non-authoritative mirror of UOA's `orgName`
  // (per-UOA-org model): refresh it wherever the verified directory arrives.
  // Display data — a failure must never fail the login.
  try {
    await syncExternalOrganizationNames(prisma, input.teamDirectory?.entries)
    await syncExternalTeamNames(prisma, input.teamDirectory?.entries)
  } catch {
    // Intentionally ignored — see above.
  }
}

/**
 * Upsert a single per-user product account link, preserving the recorded
 * `uoaSub` unless a new one is supplied. Used by the external-agent activation
 * flow to record link state (`linked` / `needs_auth` / `revoked`) alongside the
 * bulk `syncUoaProductAccountLinks` path that runs at UOA login.
 */
export const upsertProductAccountLink = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    userId: string
    productSlug: string
    status: 'linked' | 'needs_auth' | 'revoked' | 'error'
    uoaSub?: string | null
  },
): Promise<void> => {
  await prisma.productAccountLink.upsert({
    where: {
      organizationId_userId_productSlug: {
        organizationId: input.organizationId,
        userId: input.userId,
        productSlug: input.productSlug,
      },
    },
    create: {
      organizationId: input.organizationId,
      userId: input.userId,
      productSlug: input.productSlug,
      status: input.status,
      uoaSub: input.uoaSub ?? null,
      lastVerifiedAt: new Date(),
    },
    update: {
      status: input.status,
      lastVerifiedAt: new Date(),
      ...(input.uoaSub !== undefined ? { uoaSub: input.uoaSub } : {}),
    },
  })
}

const teamEnablementMetadata = (): Prisma.InputJsonObject => ({
  authority: 'nessie_projection',
  source: 'esc_team_enablement',
})

export const setProductTeamEnablement = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  input: ProductOwner & { enabled: boolean; productSlug: string },
): Promise<ProductTeamEnablementRow | null> => {
  if (!input.teamId || input.productSlug === 'nessie') {
    return null
  }

  const metadataJson = JSON.stringify(teamEnablementMetadata())
  const rows = await prisma.$queryRaw<ProductTeamEnablementRow[]>(Prisma.sql`
    WITH upserted AS (
      INSERT INTO "product_team_enablements" (
        "id",
        "organization_id",
        "team_id",
        "product_slug",
        "enabled",
        "external_org_id",
        "external_team_id",
        "configured_by_user_id",
        "metadata_json",
        "created_at",
        "updated_at"
      )
      SELECT
        gen_random_uuid(),
        CAST(${input.organizationId} AS uuid),
        CAST(${input.teamId} AS uuid),
        p."slug",
        ${input.enabled},
        t."external_org_id",
        t."external_team_id",
        CAST(${input.userId} AS uuid),
        CAST(${metadataJson} AS jsonb),
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
      FROM "integrated_products" p
      JOIN "teams" t
        ON t."id" = CAST(${input.teamId} AS uuid)
      JOIN "projects" pr
        ON pr."id" = t."project_id"
        AND pr."organization_id" = CAST(${input.organizationId} AS uuid)
      WHERE p."slug" = ${input.productSlug}
        AND p."slug" <> 'nessie'
        AND (
          ${!input.enabled}
          OR (
            t."external_org_id" IS NOT NULL
            AND t."external_team_id" IS NOT NULL
          )
        )
      ON CONFLICT ("organization_id", "team_id", "product_slug") DO UPDATE SET
        "enabled" = EXCLUDED."enabled",
        "external_org_id" = COALESCE(
          EXCLUDED."external_org_id",
          "product_team_enablements"."external_org_id"
        ),
        "external_team_id" = COALESCE(
          EXCLUDED."external_team_id",
          "product_team_enablements"."external_team_id"
        ),
        "configured_by_user_id" = EXCLUDED."configured_by_user_id",
        "metadata_json" = EXCLUDED."metadata_json",
        "updated_at" = CURRENT_TIMESTAMP
      RETURNING
        "id"::text AS "id",
        "organization_id"::text AS "organization_id",
        "team_id"::text AS "team_id",
        "product_slug",
        "enabled",
        "external_org_id",
        "external_team_id",
        "configured_by_user_id"::text AS "configured_by_user_id",
        "metadata_json",
        "created_at",
        "updated_at"
    )
    SELECT * FROM upserted
  `)

  return rows[0] ?? null
}

/**
 * The `deep-crm` enablement's metadata is its sync state — the sync
 * identity's UOA subject and credential epoch, and DeepCRM's guide texts.
 * None of it belongs on the wire: the entry's `crm` block carries everything
 * a surface may know about the team's DeepCRM.
 */
const withoutDeepCrmSyncState = (product: IntegratedProductResponse): IntegratedProductResponse =>
  product.slug === DEEP_CRM_PRODUCT_SLUG && product.teamEnablement
    ? { ...product, teamEnablement: { ...product.teamEnablement, metadata: {} } }
    : product

export const listIntegratedProducts = async (
  prisma: PrismaClient,
  owner: ProductOwner,
): Promise<IntegratedProductResponse[]> => {
  const rows = await prisma.$queryRaw<IntegratedProductRow[]>(integratedProductReadQuery(owner))

  return rows.map(mapProductRow).map(withoutDeepCrmSyncState)
}
