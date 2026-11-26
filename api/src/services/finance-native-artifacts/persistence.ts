import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { FINANCE_NATIVE_RENDER_VERSION } from '../finance-native-render/contract.js'
import { artifactInputHash } from './source.js'
import { refuseArtifact, type ArtifactRow, type ArtifactOutputRow, type FinanceNativeArtifactInput,
  type FinanceNativeArtifactFormat } from './contract.js'

type Db = PrismaClient | Prisma.TransactionClient
export async function findArtifact(db: Db, ledgerId: string, documentId: string,
  id: string): Promise<ArtifactRow | null> {
  const rows = await db.$queryRaw<ArtifactRow[]>(Prisma.sql`SELECT id, ledger_id AS "ledgerId",
    document_id AS "documentId", document_version AS "documentVersion", render_version AS "renderVersion",
    locale, input_hash AS "inputHash", input FROM finance_native_artifacts
    WHERE ledger_id=${ledgerId}::uuid AND document_id=${documentId}::uuid AND id=${id}::uuid`)
  return rows[0] ?? null
}
export async function freezeArtifact(db: PrismaClient, ledgerId: string, input: FinanceNativeArtifactInput) {
  const d = input.render.legalSource.document
  const inputHash = artifactInputHash(input)
  const rows = await db.$queryRaw<ArtifactRow[]>(Prisma.sql`INSERT INTO finance_native_artifacts
    (id,ledger_id,document_id,document_version,render_version,locale,input_hash,input)
    VALUES (${randomUUID()}::uuid,${ledgerId}::uuid,${d.id}::uuid,1,${input.render.renderVersion},
      ${input.render.locale},${inputHash},${JSON.stringify(input)}::jsonb)
    ON CONFLICT (ledger_id,document_id,document_version,render_version,locale) DO NOTHING
    RETURNING id,ledger_id AS "ledgerId",document_id AS "documentId",document_version AS "documentVersion",
      render_version AS "renderVersion",locale,input_hash AS "inputHash",input`)
  const candidates = rows.length ? rows : await db.$queryRaw<ArtifactRow[]>(Prisma.sql`SELECT id,
    ledger_id AS "ledgerId",document_id AS "documentId",document_version AS "documentVersion",
    render_version AS "renderVersion",locale,input_hash AS "inputHash",input FROM finance_native_artifacts
    WHERE ledger_id=${ledgerId}::uuid AND document_id=${d.id}::uuid AND document_version=1
      AND render_version=${input.render.renderVersion} AND locale=${input.render.locale}`)
  const artifact = candidates[0]
  if (!artifact || artifact.inputHash !== inputHash) return refuseArtifact('input_collision')
  return artifact
}
export async function findOutput(db: Db, artifactId: string, format: FinanceNativeArtifactFormat) {
  const rows = await db.$queryRaw<ArtifactOutputRow[]>(Prisma.sql`SELECT artifact_id AS "artifactId",format,
    attachment_id AS "attachmentId",sha256,byte_length AS "byteLength",page_count AS "pageCount"
    FROM finance_native_artifact_outputs WHERE artifact_id=${artifactId}::uuid AND format=${format}`)
  return rows[0] ?? null
}
export async function lockArtifact(db: Db, artifactId: string): Promise<void> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-native-artifact:' + artifactId}::text,0))`
}
export async function recordRenderFailure(db: Db, artifactId: string, format: FinanceNativeArtifactFormat,
  code: string): Promise<void> {
  await db.$executeRaw`INSERT INTO finance_native_artifact_render_events (id,artifact_id,format,outcome,code)
    VALUES (${randomUUID()}::uuid,${artifactId}::uuid,${format},'failed',${code})`
}
export async function persistOutput(db: Db, row: ArtifactOutputRow): Promise<void> {
  await db.$executeRaw`INSERT INTO finance_native_artifact_outputs
    (artifact_id,format,attachment_id,sha256,byte_length,page_count) VALUES
    (${row.artifactId}::uuid,${row.format},${row.attachmentId}::uuid,${row.sha256},${row.byteLength},${row.pageCount})`
  await db.$executeRaw`INSERT INTO finance_native_artifact_render_events
    (id,artifact_id,format,outcome,code) VALUES (${randomUUID()}::uuid,${row.artifactId}::uuid,
      ${row.format},'stored',NULL)`
}

export async function findCurrentArtifact(db: Db, query: { ledgerId: string; documentId: string; locale: string }) {
  const rows = await db.$queryRaw<ArtifactRow[]>(Prisma.sql`SELECT id,ledger_id AS "ledgerId",
    document_id AS "documentId",document_version AS "documentVersion",render_version AS "renderVersion",
    locale,input_hash AS "inputHash",input FROM finance_native_artifacts WHERE ledger_id=${query.ledgerId}::uuid
    AND document_id=${query.documentId}::uuid AND document_version=1
    AND render_version=${FINANCE_NATIVE_RENDER_VERSION} AND locale=${query.locale}`)
  return rows[0] ?? null
}
