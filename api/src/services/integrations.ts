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

type ProductOwner = {
  organizationId: string
  teamId?: string
  userId: string
}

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
  if (activeOrgId && activeTeamId) {
    rememberUoaTeamDirectory(input.userId, input.teamDirectory, now.getTime(), {
      subject: input.externalSubject, organizationId: activeOrgId, teamId: activeTeamId,
      tokenVersion: input.uoaTokenVersion,
    })
  }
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
  const rows = await prisma.$queryRaw<IntegratedProductRow[]>(Prisma.sql`
    SELECT
      p.id::text AS id,
      p.slug,
      p.name,
      p.summary,
      p.category::text AS category,
      p.launch_url,
      p.api_base_url,
      p.auth_mode::text AS auth_mode,
      p.default_install_state::text AS default_install_state,
      p.mcp_catalog_entry_id::text AS mcp_catalog_entry_id,
      p.plugin_manifest_ref,
      p.health_status::text AS health_status,
      p.health_detail,
      p.capabilities,
      p.setup_hint,
      p.sort_order,
      p.created_at,
      p.updated_at,
      pal.id::text AS account_link_id,
      pal.organization_id::text AS account_organization_id,
      pal.user_id::text AS account_user_id,
      pal.uoa_sub AS account_uoa_sub,
      pal.external_account_id AS account_external_account_id,
      pal.active_org_id AS account_active_org_id,
      pal.active_team_id AS account_active_team_id,
      pal.status::text AS account_status,
      pal.last_verified_at AS account_last_verified_at,
      pal.metadata_json AS account_metadata_json,
      pte.id::text AS team_enablement_id,
      pte.organization_id::text AS team_enablement_organization_id,
      pte.team_id::text AS team_enablement_team_id,
      pte.product_slug AS team_enablement_product_slug,
      pte.enabled AS team_enablement_enabled,
      pte.external_org_id AS team_enablement_external_org_id,
      pte.external_team_id AS team_enablement_external_team_id,
      pte.configured_by_user_id::text AS team_enablement_configured_by_user_id,
      pte.metadata_json AS team_enablement_metadata_json,
      pte.created_at AS team_enablement_created_at,
      pte.updated_at AS team_enablement_updated_at,
      mcp_instance.id::text AS mcp_instance_id,
      mcp_instance.catalog_entry_id::text AS mcp_instance_catalog_entry_id,
      mcp_instance.scope_type::text AS mcp_instance_scope_type,
      mcp_instance.scope_id::text AS mcp_instance_scope_id,
      mcp_instance.lifecycle_state::text AS mcp_instance_lifecycle_state,
      mcp_instance.health_last_checked_at AS mcp_instance_health_last_checked_at,
      mcp_instance.health_failure_count AS mcp_instance_health_failure_count,
      mcp_instance.last_error AS mcp_instance_last_error,
      mcp_instance.tool_count AS mcp_instance_tool_count,
      mcp_instance.created_at AS mcp_instance_created_at,
      mcp_instance.updated_at AS mcp_instance_updated_at
    FROM integrated_products p
    LEFT JOIN product_account_links pal
      ON pal.product_slug = p.slug
      AND pal.organization_id = CAST(${owner.organizationId} AS uuid)
      AND pal.user_id = CAST(${owner.userId} AS uuid)
    LEFT JOIN product_team_enablements pte
      ON pte.product_slug = p.slug
      AND pte.organization_id = CAST(${owner.organizationId} AS uuid)
      AND pte.team_id = CAST(${owner.teamId ?? null} AS uuid)
    LEFT JOIN LATERAL (
      SELECT
        msi.id,
        msi.catalog_entry_id,
        msi.scope_type,
        msi.scope_id,
        msi.lifecycle_state,
        msi.health_last_checked_at,
        msi.health_failure_count,
        msi.last_error,
        CASE
          WHEN jsonb_typeof(msi.discovered_tools) = 'array'
            THEN jsonb_array_length(msi.discovered_tools)
          ELSE 0
        END AS tool_count,
        msi.created_at,
        msi.updated_at
      FROM mcp_server_instances msi
      WHERE p.mcp_catalog_entry_id IS NOT NULL
        AND msi.catalog_entry_id = p.mcp_catalog_entry_id
        AND msi.organization_id = CAST(${owner.organizationId} AS uuid)
        AND (
          (
            CAST(${owner.teamId ?? null} AS uuid) IS NOT NULL
            AND msi.scope_type = 'team'::"McpServerScopeType"
            AND msi.scope_id = CAST(${owner.teamId ?? null} AS uuid)
          )
          OR (
            msi.scope_type = 'organization'::"McpServerScopeType"
            AND msi.scope_id = CAST(${owner.organizationId} AS uuid)
          )
          OR msi.scope_type = 'system'::"McpServerScopeType"
        )
      ORDER BY
        CASE
          WHEN msi.scope_type = 'team'::"McpServerScopeType" THEN 1
          WHEN msi.scope_type = 'organization'::"McpServerScopeType" THEN 2
          WHEN msi.scope_type = 'system'::"McpServerScopeType" THEN 3
          ELSE 4
        END,
        CASE
          WHEN msi.lifecycle_state = 'active'::"McpServerLifecycleState" THEN 1
          WHEN msi.lifecycle_state = 'pending_setup'::"McpServerLifecycleState" THEN 2
          WHEN msi.lifecycle_state = 'error'::"McpServerLifecycleState" THEN 3
          ELSE 4
        END,
        msi.updated_at DESC
      LIMIT 1
    ) mcp_instance ON TRUE
    WHERE p.slug <> 'nessie'
    ORDER BY p.sort_order ASC, p.name ASC
  `)

  return rows.map(mapProductRow).map(withoutDeepCrmSyncState)
}
