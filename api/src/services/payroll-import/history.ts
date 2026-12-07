import { Prisma } from '@prisma/client'
import { hoursPeriod, receiptSchema } from '@nessie/schemas/payroll-import'
import { z } from 'zod'
import { missing } from '../finance-payroll/records.js'

type Tx = Prisma.TransactionClient
export const importAction = (target: string) => hoursPeriod(target) ? 'time_import' as const : target === 'people' ? 'importPeople' as const : 'import' as const
export const undoAction = (target: string) => hoursPeriod(target) ? 'time_undoImport' as const : target === 'people' ? 'undoPeople' as const : 'undoImport' as const
// Inspect the same dependencies that the immutable-history triggers and foreign keys protect during undo.
const peopleBlock = Prisma.sql`CASE
  WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(m.command->'snapshots') s JOIN payroll_entries e
    ON e.book_id=m.book_id AND e.term_id::text=s->>'termId') THEN 'usedInRun'
  WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(m.command->'snapshots') s WHERE
    EXISTS (SELECT 1 FROM payroll_time_days d WHERE d.book_id=m.book_id AND d.term_id::text=s->>'termId')
    OR EXISTS (SELECT 1 FROM payroll_time_rates r WHERE r.book_id=m.book_id AND r.term_id::text=s->>'termId')
    OR EXISTS (SELECT 1 FROM payroll_terms t WHERE t.book_id=m.book_id AND t.replaces_term_id::text=s->>'termId')
    OR (s->>'created'='true' AND (
      EXISTS (SELECT 1 FROM payroll_terms t WHERE t.book_id=m.book_id AND t.employee_id::text=s->>'employeeId'
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(m.command->'snapshots') own WHERE own->>'termId'=t.id::text))
      OR EXISTS (SELECT 1 FROM payroll_country_facts f WHERE f.book_id=m.book_id AND f.employee_id::text=s->>'employeeId')
      OR EXISTS (SELECT 1 FROM payroll_mutations u WHERE u.book_id=m.book_id AND u.action IN ('member','payslipName')
        AND u.result_id::text=s->>'employeeId')
    ))) THEN 'laterRecords' END`
const runBlock = Prisma.sql`CASE
  WHEN NOT EXISTS (SELECT 1 FROM payroll_periods p WHERE p.book_id=m.book_id AND p.id::text=m.command->>'periodId'
    AND p.status='draft') THEN 'runClosed'
  WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(m.command->'snapshots') s WHERE NOT EXISTS (
    SELECT 1 FROM payroll_entries e WHERE e.book_id=m.book_id AND e.period_id::text=m.command->>'periodId'
      AND e.id::text=s->>'entryId' AND e.source->>'importId'=m.key::text)) THEN 'entryChanged' END`

const hoursBlock = Prisma.sql`CASE
  WHEN NOT EXISTS (SELECT 1 FROM payroll_periods p WHERE p.book_id=m.book_id AND p.id::text=m.command->>'periodId'
    AND p.status='draft') THEN 'runClosed'
  WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(m.command->'snapshots') s WHERE NOT EXISTS (
    SELECT 1 FROM payroll_time_days d WHERE d.book_id=m.book_id AND d.id::text=s->>'revisionId' AND d.state='entered'
      AND NOT EXISTS (SELECT 1 FROM payroll_time_days later WHERE later.book_id=d.book_id AND later.period_id=d.period_id
        AND later.employee_id=d.employee_id AND later.worked_on=d.worked_on AND later.revision>d.revision))) THEN 'entryChanged' END`

export async function history(tx: Tx, bookId: string, target: string, hash?: string,
  employerId?: string, receiptId?: string) {
  const rows = await tx.$queryRaw<{ id:string; name:string; at:Date; count:number; blocked:string|null; undone:boolean }[]>`
    SELECT m.key AS id, m.command->'source'->>'name' AS name, m.created_at AS at,
      (m.command->>'count')::integer AS count, ${target === 'people' ? peopleBlock : hoursPeriod(target) ? hoursBlock : runBlock} AS blocked,
      EXISTS (SELECT 1 FROM payroll_mutations u WHERE u.book_id=m.book_id AND u.action=${undoAction(target)}
        AND u.result_id=m.key) AS undone
    FROM payroll_mutations m WHERE m.book_id=${bookId}::uuid AND m.action=${importAction(target)}
      AND m.command->>'target'=${target}
      AND (${receiptId ?? null}::uuid IS NULL OR m.key=${receiptId ?? null}::uuid)
      AND (${employerId ?? null}::text IS NULL OR m.command->'choices'->>'employerId'=${employerId ?? null}::text)
      AND (${hash ?? null}::text IS NULL OR m.command->>'hash'=${hash ?? null}::text)
    ORDER BY m.created_at DESC, m.key DESC`
  return rows.map(r => receiptSchema.parse({ ...r, date:r.at.toISOString(),
    canUndo: !r.undone && !r.blocked, undoBlocked: r.undone ? undefined : r.blocked ?? undefined }))
}
export async function evidence(tx: Tx, bookId: string,target: string,id: string) {
  const found = await tx.payrollMutation.findFirst({ where:{ bookId,key:id,action:importAction(target),
    command:{ path:['target'], equals:target } }, select:{ command:true } })
  return found?.command ?? missing()
}
export async function previousMapping(tx: Tx, bookId: string,target: string, columnsKey:string) {
  const [saved] = await tx.$queryRaw<{mapping:unknown}[]>`SELECT command->'choices'->'mapping' AS mapping FROM payroll_mutations
    WHERE book_id=${bookId}::uuid AND action=${importAction(target)} AND command->>'columnsKey'=${columnsKey}
    ORDER BY created_at DESC LIMIT 1`
  return saved?.mapping
}
export const snapshotSchema = z.object({ employeeId:z.string().uuid(),
  row:z.number().int(), entryId:z.string().uuid().optional(), revisionId:z.string().uuid().optional(),
  termId:z.string().uuid().optional(), created:z.boolean().optional(),
    before:z.object({ termId:z.string(), lines:z.any(),
    source:z.any(), sourceReference:z.string(), gross:z.string(), net:z.string(),
      employerLiability:z.string() }).nullable().optional() })
