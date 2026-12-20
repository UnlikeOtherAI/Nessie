import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { FinanceInvoiceLocaleSchema, type FinanceInvoiceLocale } from '@nessie/schemas/finance-invoice-appearance'
import { defaultInvoiceLocaleForCountry } from '@nessie/schemas/finance-invoicing-jurisdictions'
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
export async function freezeArtifact(db: Db, ledgerId: string, input: FinanceNativeArtifactInput) {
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

/**
 * Look up the exact retained artifact recorded on legal finalization so issued documents
 * never drift in locale or version.
 */
export async function findRetainedIssuedArtifact(
  db: Db,
  ledgerId: string,
  documentId: string,
): Promise<ArtifactRow | null> {
  const rows = await db.$queryRaw<ArtifactRow[]>(Prisma.sql`SELECT a.id, a.ledger_id AS "ledgerId",
    a.document_id AS "documentId", a.document_version AS "documentVersion", a.render_version AS "renderVersion",
    a.locale, a.input_hash AS "inputHash", a.input
    FROM finance_native_legal_finalizations f
    JOIN finance_native_artifacts a
      ON a.ledger_id = f.ledger_id AND a.document_id = f.document_id AND a.id = (f.artifact->>'id')::uuid
    WHERE f.ledger_id = ${ledgerId}::uuid AND f.document_id = ${documentId}::uuid`)
  return rows[0] ?? null
}

/**
 * Resolve the authoritative issue-time locale from the document's pinned issuer version
 * (independent of caller permissions).
 */
export async function resolveDocumentAuthoritativeLocale(
  db: Db,
  ledgerId: string,
  documentId: string,
): Promise<{ appearanceLocale: FinanceInvoiceLocale | null; fallbackLocale: FinanceInvoiceLocale } | null> {
  const rows = await db.$queryRaw<Array<{ appearanceLocale: string | null; issuingCountryCode: string | null }>>(Prisma.sql`
    SELECT v.appearance->>'documentLocale' AS "appearanceLocale",
           v.configuration->>'issuingCountryCode' AS "issuingCountryCode"
    FROM finance_native_documents d
    JOIN finance_native_issuer_versions v
      ON v.ledger_id = d.ledger_id AND v.issuer_id = d.issuer_id AND v.version = d.issuer_version
    WHERE d.ledger_id = ${ledgerId}::uuid AND d.id = ${documentId}::uuid`)
  const row = rows[0]
  if (!row) return null
  const parsedAppearance = row.appearanceLocale ? FinanceInvoiceLocaleSchema.safeParse(row.appearanceLocale) : null
  return {
    appearanceLocale: parsedAppearance?.success ? parsedAppearance.data : null,
    fallbackLocale: defaultInvoiceLocaleForCountry(row.issuingCountryCode),
  }
}
