import { retainBytes } from '../finance-native-legal/custody.js'
import { Readable } from 'node:stream'
import type { FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeAccessError, prepareFinanceNativeAccess, type FinanceNativeRuntime } from '../finance-native-access.js'
import { isPairedFinanceHuman, pairedFinanceScopes } from '../finance-paired-access.js'
import { FINANCE_NATIVE_RENDER_VERSION, FinanceNativeRenderError, loadVerifiedInvoiceLogoBytes,
  renderFinanceNativeDocument, renderFinanceNativePrintable,
  type FinanceNativeRenderAssets } from '../finance-native-render/index.js'
import { FinanceNativeRenderInputSchema } from '../finance-native-render/contract.js'
import { financeNativeRenderLayout } from '../finance-native-render/source.js'
import { findArtifact, findOutput, freezeArtifact, lockArtifact, persistOutput, recordRenderFailure,
  findCurrentArtifact, findRetainedIssuedArtifact, resolveDocumentAuthoritativeLocale } from './persistence.js'
import { loadArtifactInput, recheckArtifactSources, fenceArtifactTicketSources, artifactInputHash, type ArtifactSourceDeps } from './source.js'
import { FinanceNativeArtifactPrepareSchema, FinanceNativeArtifactReadSchema, FinanceNativeArtifactStoredInputSchema,
  FinanceNativeArtifactReceiptSchema, FinanceNativeArtifactError, parseArtifact, refuseArtifact,
  type ArtifactRow, type ArtifactOutputRow, type FinanceNativeArtifactPrepare, type FinanceNativeArtifactRead } from './contract.js'
import { readFrozenArtifactBytes, financeNativeArtifactRange, financeNativeArtifactFilename } from './bytes.js'

export type FinanceNativeArtifactDeps = ArtifactSourceDeps & { fileService: FileService }
const receipt = (artifact: ArtifactRow, output: ArtifactOutputRow) => FinanceNativeArtifactReceiptSchema.parse({
  artifactId: artifact.id, documentId: artifact.documentId, documentVersion: artifact.documentVersion,
  renderVersion: artifact.renderVersion, inputHash: artifact.inputHash, format: output.format,
  sha256: output.sha256, byteLength: output.byteLength, customerAvailability: 'not_asserted',
})
/** Private, selected-team output only. A receipt/hash is never authority or evidence of customer delivery. */
export function createFinanceNativeArtifactService(deps: FinanceNativeArtifactDeps) {
  const db = deps.prisma
  const accessFor = (actor: AuthorizedActionContext, kind: 'invoice' | 'credit', runtime?: FinanceNativeRuntime,
    pairedPdf = false) => {
    // Existing document receipts do not represent artifact bytes, retained file pins or format commitments.
    if (pairedPdf ? !isPairedFinanceHuman(actor)
      : actor.actor.actorType !== 'user' || actor.actionContext.agentId || actor.actionContext.toolId
      || actor.actionContext.agentCredentialId) throw new FinanceNativeAccessError('disclosure_unrepresentable')
    return prepareFinanceNativeAccess(db, actor, {
      resourceType: kind === 'invoice' ? 'finance_invoice' : 'finance_credit', action: 'view' }, runtime)
  }
  const storedInput = (artifact: ArtifactRow, kind: 'invoice' | 'credit') => {
    const input = parseArtifact(FinanceNativeArtifactStoredInputSchema, artifact.input)
    const d = input.render.legalSource.document
    if (d.id !== artifact.documentId || d.kind !== kind || d.authority.ledger.kind !== 'native'
      || d.authority.ledger.ledgerId !== artifact.ledgerId || artifact.documentVersion !== 1
      || artifact.locale !== input.render.locale || artifact.renderVersion !== input.render.renderVersion
      || artifact.inputHash !== artifactInputHash(input)) return refuseArtifact('integrity_failed')
    return input
  }
  const artifacts = {
    async prepare(source: AuthorizedActionContext, raw: FinanceNativeArtifactPrepare, runtime?: FinanceNativeRuntime,
      pairedPdf = false) {
      const query = parseArtifact(FinanceNativeArtifactPrepareSchema, raw)
      const access = await accessFor(source, query.kind, runtime, pairedPdf)
      const affirmScope = async (client: Parameters<typeof access.consume>[0]) => {
        if (pairedPdf && !await pairedFinanceScopes(client, source, ['finance_read', 'finance_write', 'clients_read']))
          throw new FinanceNativeAccessError('agent_scope_missing')
      }
      await affirmScope(db)
      await access.recheckDelivery(db)
      let artifact: ArtifactRow | null = null
      try {
        let actor = await access.consume(db)
        const scope = await db.financeNativeLedger.findFirst({ where: { id: query.ledgerId,
          organizationId: access.organizationId, teamId: access.teamId }, select: { id: true, entityKey: true } })
        if (!scope) return refuseArtifact('not_found')
        // Once legally finalized, the retained issued artifact is immutable;
        // never select a different locale or rendition.
        const retained = await findRetainedIssuedArtifact(db, query.ledgerId, query.documentId)
        if (retained) {
          if (query.locale && query.locale !== retained.locale) return refuseArtifact('invalid_request')
          artifact = retained
        } else {
          const docLocale = await resolveDocumentAuthoritativeLocale(db, query.ledgerId, query.documentId)
          const effectiveLocale = docLocale?.appearanceLocale ?? query.locale ?? docLocale?.fallbackLocale
          artifact = effectiveLocale
            ? await findCurrentArtifact(db, {
              ledgerId: query.ledgerId, documentId: query.documentId, locale: effectiveLocale,
            })
            : null
        }
        if (!artifact) {
          const input = await loadArtifactInput(deps, actor, query)
          financeNativeRenderLayout(input.render)
          await recheckArtifactSources(deps, actor, input, runtime)
          artifact = await db.$transaction(async tx => {
            await access.lockForCommit(tx)
            await affirmScope(tx)
            await fenceArtifactTicketSources(tx, await access.consume(tx), input)
            return freezeArtifact(tx, query.ledgerId, input)
          }, { timeout: 15_000 })
          actor = await access.consume(db)
        }
        const input = storedInput(artifact, query.kind)
        await recheckArtifactSources(deps, actor, input, runtime)
        let output = await findOutput(db, artifact.id, query.format)
        if (!output) {
          // Never relabel a retired template or refresh the stored commercial source.
          if (artifact.renderVersion !== FINANCE_NATIVE_RENDER_VERSION) return refuseArtifact('render_failed')
          const renderInput = FinanceNativeRenderInputSchema.parse(input.render)
          let assets: FinanceNativeRenderAssets | undefined
          const logo = renderInput.legalSource.appearance?.logo ?? null
          if (logo) {
            try {
              const verifiedLogo = await loadVerifiedInvoiceLogoBytes(
                db, deps.fileService,
                { organizationId: access.organizationId, teamId: access.teamId, entityKey: scope.entityKey },
                logo,
              )
              assets = { logo: verifiedLogo }
            } catch {
              throw new FinanceNativeRenderError('logo_unavailable')
            }
          }
          const bytes = query.format === 'pdf'
            ? { ...(await renderFinanceNativeDocument(renderInput, assets)).pdf }
            : { ...renderFinanceNativePrintable(renderInput, assets).printable, pageCount: null }
          const pageCount = bytes.pageCount
          actor = await access.consume(db)
          await recheckArtifactSources(deps, actor, input, runtime)
          const named = financeNativeArtifactFilename(input.render.legalSource.document.number, query.format)
          const filename = named.filename
          const artifactId = artifact.id
          try {
            await deps.fileService.store({ organizationId: access.organizationId, uploaderId: null,
              attribution: { organizationId: access.organizationId, teamId: access.teamId,
                userId: access.sponsorUserId, actorId: actor.actor.actorId, actorType: actor.actor.actorType,
                uoaIdentity: actor.actionContext.uoaIdentity }, scope: { teamId: access.teamId },
              filename, mime: bytes.contentType, body: Readable.from([bytes.bytes]), computeDigest: true,
              onStored: async (tx, attachment, written) => {
                await lockArtifact(tx, artifactId)
                await access.lockForCommit(tx)
                await affirmScope(tx)
                await fenceArtifactTicketSources(tx, await access.consume(tx), input)
                if (await findOutput(tx, artifactId, query.format)) return refuseArtifact('input_collision')
                if (written.contentDigest !== 'sha256:' + bytes.sha256
                  || attachment.sizeBytes !== BigInt(bytes.bytes.length)) return refuseArtifact('integrity_failed')
                await persistOutput(tx, { artifactId, format: query.format, attachmentId: attachment.id,
                  sha256: bytes.sha256, byteLength: bytes.bytes.length, pageCount })
                await retainBytes(tx, attachment.id, 'artifact', artifactId, bytes.sha256, bytes.bytes)
                await access.consume(tx)
              } })
          } catch (error) {
            // A racing exact output or a lost store response recovers the accepted immutable file.
            output = await findOutput(db, artifactId, query.format)
            if (!output) throw error
          }
          output = output ?? await findOutput(db, artifactId, query.format)
        }
        if (!output) return refuseArtifact('storage_unavailable')
        await readFrozenArtifactBytes(deps.fileService, access.organizationId, output)
        await recheckArtifactSources(deps, await access.consume(db), input, runtime)
        await access.recheckDelivery(db)
        return receipt(artifact, output)
      } catch (error) {
        try {
          if (artifact) await recordRenderFailure(db, artifact.id, query.format,
            error instanceof FinanceNativeRenderError ? error.code : 'output_unavailable')
        } catch { await access.recheckDelivery(db); return refuseArtifact('storage_unavailable') }
        await access.recheckDelivery(db)
        if (error instanceof FinanceNativeRenderError) throw new FinanceNativeArtifactError('render_failed')
        if (error instanceof FinanceNativeArtifactError || error instanceof FinanceNativeAccessError) throw error
        throw new FinanceNativeArtifactError('storage_unavailable', error)
      }
    },
    async open(source: AuthorizedActionContext, raw: FinanceNativeArtifactRead,
      request: { range?: string; ifRange?: string } = {}, runtime?: FinanceNativeRuntime, pairedPdf = false) {
      const query = parseArtifact(FinanceNativeArtifactReadSchema, raw)
      const access = await accessFor(source, query.kind, runtime, pairedPdf)
      await access.recheckDelivery(db)
      try {
        const scope = await db.financeNativeLedger.findFirst({ where: { id: query.ledgerId,
          organizationId: access.organizationId, teamId: access.teamId }, select: { id: true, entityKey: true } })
        if (!scope) return refuseArtifact('not_found')
        const artifact = await findArtifact(db, query.ledgerId, query.documentId, query.artifactId)
        if (!artifact) return refuseArtifact('not_found')
        const input = storedInput(artifact, query.kind)
        const check = async () => {
          try {
            await recheckArtifactSources(deps, await access.consume(db), input, runtime)
            await access.recheckDelivery(db)
          } catch (error) {
            await access.recheckDelivery(db)
            if (error instanceof FinanceNativeAccessError) throw error
            return refuseArtifact('source_unavailable')
          }
        }
        await check()
        const output = await findOutput(db, artifact.id, query.format)
        if (!output) return refuseArtifact('not_found')
        const bytes = await readFrozenArtifactBytes(deps.fileService, access.organizationId, output)
        await check()
        const etag = '"' + output.sha256 + '"'
        const rangeHeader = request.ifRange && request.ifRange !== etag ? undefined : request.range
        const range = financeNativeArtifactRange(rangeHeader, bytes.length)
        const body = range ? bytes.subarray(range.start, range.end + 1) : bytes
        const named = financeNativeArtifactFilename(input.render.legalSource.document.number, query.format)
        const hasLogo = Boolean(input.render.legalSource.appearance?.logo)
        const headers: Record<string, string> = { 'Content-Type': query.format === 'pdf'
          ? 'application/pdf' : 'text/html; charset=utf-8', 'Content-Length': String(body.length),
        'Content-Disposition': (query.disposition === 'preview' ? 'inline; ' : 'attachment; ')
          + named.disposition,
        'Cache-Control': 'private, no-store', 'Accept-Ranges': 'bytes', ETag: etag,
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'SAMEORIGIN',
        'Content-Security-Policy': (query.format === 'html'
          ? (hasLogo ? "sandbox; style-src 'unsafe-inline'; img-src data:; " : "sandbox; style-src 'unsafe-inline'; ")
          : '')
          + "default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'" }
        if (range) headers['Content-Range'] = 'bytes ' + range.start + '-' + range.end + '/' + bytes.length
        // The stream retains the original opaque authority, rechecking before every bounded byte release.
        const stream = Readable.from((async function* () {
          for (let offset = 0; offset < body.length; offset += 1024 * 1024) {
            await check()
            yield body.subarray(offset, offset + 1024 * 1024)
          }
        })())
        return { statusCode: range ? 206 : 200, headers, stream, recheck: check,
          receipt: receipt(artifact, output), customerAvailability: 'not_asserted' as const }
      } catch (error) {
        await access.recheckDelivery(db)
        if (error instanceof FinanceNativeArtifactError || error instanceof FinanceNativeAccessError) throw error
        throw new FinanceNativeArtifactError('storage_unavailable', error)
      }
    },
  }
  return Object.freeze({
    prepare: (source: AuthorizedActionContext, input: FinanceNativeArtifactPrepare, runtime?: FinanceNativeRuntime) =>
      artifacts.prepare(source, input, runtime),
    preparePairedPdf: (source: AuthorizedActionContext, input: Omit<FinanceNativeArtifactPrepare, 'format'>) =>
      artifacts.prepare(source, { ...input, format: 'pdf' }, undefined, true),
    open: (source: AuthorizedActionContext, input: FinanceNativeArtifactRead,
      request: { range?: string; ifRange?: string } = {}, runtime?: FinanceNativeRuntime) =>
      artifacts.open(source, input, request, runtime),
    openPairedPdf: (source: AuthorizedActionContext,
      input: Pick<FinanceNativeArtifactRead, 'ledgerId' | 'documentId' | 'artifactId' | 'kind'>) =>
      artifacts.open(source, { ...input, format: 'pdf', disposition: 'download' }, {}, undefined, true),
  })
}
export type FinanceNativeArtifactService = ReturnType<typeof createFinanceNativeArtifactService>
export { FinanceNativeArtifactError, FinanceNativeArtifactPrepareSchema, FinanceNativeArtifactReadSchema,
  FinanceNativeArtifactReceiptSchema } from './contract.js'
export type { FinanceNativeArtifactPrepare, FinanceNativeArtifactRead } from './contract.js'

export { persistFinanceNativeArtifactSources } from './original-files.js'

export { sendFinanceNativeArtifact } from './delivery.js'
