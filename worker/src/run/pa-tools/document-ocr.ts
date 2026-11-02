import { attributionFromActorContext } from '@nessie/runtime'
import { createDocumentOcr } from '../../documents/mistral-ocr.js'
import type { DocumentOcr } from '../../documents/pdf-extraction.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/** The same caller provenance and private-inference boundary for both document tools. */
export const toolDocumentOcr = (context: BuiltinToolRuntimeContext): DocumentOcr => {
  const ocr = createDocumentOcr({
    attribution: attributionFromActorContext(context.actorContext, {
      agentId: context.agentId, agentKind: context.agentKind, runId: context.run.id,
    }),
    ledgerIdentity: context.ledgerIdentity,
    toolCallId: context.toolCallId ?? '',
    signal: context.signal,
  })
  return async (source, pages) => {
    if (context.runContext?.run.personalInferenceSnapshot != null) {
      throw new Error('This private inference source cannot send document bytes to external OCR.')
    }
    return ocr(source, pages)
  }
}
