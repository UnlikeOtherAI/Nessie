import { FinanceNativeIdSchema } from '@nessie/schemas'
import { z } from 'zod'
import { FinanceNativeArtifactError } from '../../services/finance-native-artifacts/index.js'
import type { McpToolDefinition } from '../tool-context.js'
import { financeTool, guardFinance } from './finance-access.js'

const pdf = z.object({ ledgerId: FinanceNativeIdSchema, documentId: FinanceNativeIdSchema,
  artifactId: FinanceNativeIdSchema, kind: z.enum(['invoice', 'credit']) }).strict()

export const financeDocumentArtifactTool = (): McpToolDefinition => financeTool({
  name: 'nessie_finance_document_pdf_get', title: 'Read a frozen invoice or credit PDF', effect: 'read',
  description: 'Return the exact frozen PDF and its SHA-256 by document and artifact ID. Obtain the artifact ID from '
    + 'the preparation. Requires Read Finance and Read Clients, and current access to every retained source.',
  inputSchema: pdf.shape, scopes: ['finance_read', 'clients_read'],
  run: (session, input) => {
    const query = pdf.parse(input)
    const resourceType = query.kind === 'invoice' ? 'finance_invoice' : 'finance_credit'
    return guardFinance(session, [{ resourceType, action: 'view' }], async () => {
      const original = await session.finance.reviewed().lifecycle.artifacts.openPairedPdf(session.actor, query)
      const chunks: Buffer[] = []
      let length = 0
      for await (const chunk of original.stream) {
        const bytes = Buffer.from(chunk)
        length += bytes.length
        if (length > original.receipt.byteLength) throw new FinanceNativeArtifactError('integrity_failed')
        chunks.push(bytes)
      }
      if (length !== original.receipt.byteLength) throw new FinanceNativeArtifactError('integrity_failed')
      session.beforeRelease(original.recheck)
      return { ...original.receipt, mime: 'application/pdf', base64: Buffer.concat(chunks, length).toString('base64') }
    })
  },
})
