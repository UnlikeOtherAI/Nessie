import type { Prisma } from '@prisma/client'
import { hoursPeriod, receiptSchema } from '@nessie/schemas/payroll-import'
import { z } from 'zod'
import { missing } from '../finance-payroll/records.js'

type Tx = Prisma.TransactionClient
export const importAction = (target: string) => hoursPeriod(target) ? 'time_import' as const : target === 'people' ? 'importPeople' as const : 'import' as const
export const undoAction = (target: string) => hoursPeriod(target) ? 'time_undoImport' as const : target === 'people' ? 'undoPeople' as const : 'undoImport' as const
export async function history(tx: Tx, bookId: string, target: string, hash?: string, employerId?: string) {
  const rows = await tx.$queryRaw<{ id:string; name:string; at:Date; count:number; canUndo:boolean; undone:boolean }[]>`
    SELECT m.key AS id, m.command->'source'->>'name' AS name, m.created_at AS at,
      (m.command->>'count')::integer AS count,
      (m.action = 'importPeople' OR EXISTS (SELECT 1 FROM payroll_periods p WHERE p.book_id=m.book_id
        AND p.id::text=m.command->>'periodId' AND p.status='draft')) AS "canUndo", EXISTS (SELECT 1 FROM payroll_mutations u WHERE
        u.book_id=m.book_id AND u.action=${undoAction(target)} AND u.result_id=m.key) AS undone
    FROM payroll_mutations m WHERE m.book_id=${bookId}::uuid AND m.action=${importAction(target)}
      AND m.command->>'target'=${target}
      AND (${employerId ?? null}::text IS NULL OR m.command->'choices'->>'employerId'=${employerId ?? null}::text)
      AND (${hash ?? null}::text IS NULL OR m.command->>'hash'=${hash ?? null}::text)
    ORDER BY m.created_at DESC`
  return rows.map(r => receiptSchema.parse({ ...r, date:r.at.toISOString() }))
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
