import { Prisma } from '@prisma/client'

type Tx = Prisma.TransactionClient
type Scope = { organizationId: string; teamId: string }

// Drafts with missing pay, and runs with an exclusion but no entry in this department, still need a doorway.
export async function departmentPeriods(tx: Tx, scope: Scope, limits: string[], periodId?: string) {
  if (!limits.length) return []
  const departments = Prisma.join(limits.map(id => Prisma.sql`${id}::uuid`))
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM payroll_periods p JOIN payroll_books b ON b.id = p.book_id
    WHERE b.organization_id = ${scope.organizationId}::uuid AND b.team_id = ${scope.teamId}::uuid
      ${periodId ? Prisma.sql`AND p.id = ${periodId}::uuid` : Prisma.empty}
      AND (EXISTS (SELECT 1 FROM payroll_entries e JOIN payroll_terms t ON t.id = e.term_id
        WHERE e.period_id = p.id AND t.department_id IN (${departments}))
      OR EXISTS (SELECT 1 FROM payroll_mutations m WHERE m.book_id = b.id AND m.result_id = p.id
        AND m.action = 'participation' AND (m.command->>'departmentId')::uuid IN (${departments}))
      OR (p.status = 'draft' AND p.corrects_period_id IS NULL AND EXISTS (
        SELECT 1 FROM payroll_employees e JOIN LATERAL (
          SELECT t.currency, t.department_id FROM payroll_terms t WHERE t.employee_id = e.id
          AND t.superseded_at IS NULL AND t.effective_on <= p.end_on ORDER BY t.effective_on DESC LIMIT 1
        ) current_term ON current_term.currency = p.currency AND current_term.department_id IN (${departments})
        WHERE e.book_id = b.id AND e.employer_id IS NOT DISTINCT FROM p.employer_id)))`
  return rows.map(row => row.id)
}
