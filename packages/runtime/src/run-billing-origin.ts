import { Prisma, type PrismaClient } from '@prisma/client'

import type { LedgerAttribution } from './ledger.js'

type OriginRow = {
  run_id: string
  organization_id: string
  team_id: string
  project_id: string | null
  uoa_org_id: string
  uoa_team_id: string
  owner_subject: string
  admitted_at: Date
  budget_run_id: string
  root_owner_subject: string | null
  root_admitted_at: Date | null
}

/** The queue admission owns this proof. A resumed session cannot replace it. */
export async function loadRunBillingOrigin(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  attribution: LedgerAttribution,
  subject: string,
): Promise<Record<string, string>> {
  if (!attribution.runId) return {}
  // The budget root is the job's first run, wherever its thread lives: a
  // specialist works under its own project. Team and UOA identity bound it.
  const rows = await prisma.$queryRaw<OriginRow[]>(Prisma.sql`
    SELECT origin.*, root.owner_subject AS root_owner_subject,
      root.admitted_at AS root_admitted_at
    FROM run_billing_origins AS origin
    LEFT JOIN run_billing_origins AS root ON root.run_id = origin.budget_run_id
      AND root.organization_id = origin.organization_id
      AND root.team_id = origin.team_id
      AND root.uoa_org_id = origin.uoa_org_id
      AND root.uoa_team_id = origin.uoa_team_id
    WHERE origin.run_id = ${attribution.runId}::uuid
  `)
  const row = rows[0]
  // Named system work or historical admissions may lack a durable run owner.
  // Their absence is explicit; UOA cannot claim complete run-budget evidence.
  if (!row) return {}
  if (row.organization_id !== attribution.organizationId
    || row.team_id !== attribution.teamId
    || row.project_id !== (attribution.projectId ?? null)
    || row.uoa_org_id !== attribution.uoaIdentity?.organizationId
    || row.uoa_team_id !== attribution.uoaIdentity?.teamId
    || row.owner_subject !== subject) {
    throw new Error('The paid run does not match its captured billing origin.')
  }
  return {
    run_started_at: row.admitted_at.toISOString(),
    run_owner_sub: row.owner_subject,
    budget_run_id: row.budget_run_id,
    ...(row.root_admitted_at && row.root_owner_subject ? {
      budget_run_started_at: row.root_admitted_at.toISOString(),
      budget_run_owner_sub: row.root_owner_subject,
    } : {}),
  }
}
