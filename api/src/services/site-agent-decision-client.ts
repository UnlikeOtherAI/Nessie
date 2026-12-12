import {
  completeLedgerAttribution, createInferenceService,
  type CreateModelClientOptions, type InferenceResult, type InferenceService, type LedgerAttribution,
  type ModelMessage, type ModelProviderConfig, type ToolSchemaDescriptor,
} from '@nessie/runtime'

export type SiteAgentDecisionClient = {
  decide: (messages: ModelMessage[], tools: ToolSchemaDescriptor[], usage: LedgerAttribution) => Promise<
    Pick<InferenceResult, 'toolCalls' | 'outputText' | 'finishReason'>>
  close: () => void
}

/** Native tool selection shares the normal signed transport and durable usage sink. */
export const createSiteAgentDecisionClient = (
  config: ModelProviderConfig, options: Pick<CreateModelClientOptions, 'requestHeaders' | 'recordUsage'>,
  inference: Pick<InferenceService, 'run' | 'close'> = createInferenceService(config),
): SiteAgentDecisionClient => {
  return {
    close: () => inference.close(),
    decide: async (messages, tools, usage) => {
      const attribution = completeLedgerAttribution(usage, 'site-agent-pilot')
      const result = await inference.run({ messages, tools, toolChoice: 'required', maxOutputTokens: 2_000,
        requestHeaders: await options.requestHeaders?.(attribution) })
      // The production sink handles accounting failures without logging ephemeral page content.
      await options.recordUsage?.(result.invocations, attribution)
      return result
    },
  }
}
