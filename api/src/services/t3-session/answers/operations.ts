/** Canonical finite operation inventory for UI, WebMCP and internal/external MCP adapters.
 * Descriptors grant no authority and do not advertise a bound runtime handler.
 * Original input/result codecs remain in @nessie/t3-session-source/contracts.
 */
export const T3_ANSWER_OPERATIONS = [
  { operation: 'runtime-request.respond', method: 'orchestration.dispatchCommand', mode: 'finite',
    inputCodec: 'OrchestrationV2Command', resultCodec: 'OrchestrationV2DispatchCommandResult',
    grant: 'session.control', retry: 'same-command-id-and-exact-body',
    evidence: ['command-claim', 'engine-resolution', 'provider-delivery'], secretInput: 'canonical-reference-only' },
  { operation: 'thread.user-input.dismiss', method: 'orchestration.dispatchCommand', mode: 'finite',
    inputCodec: 'OrchestrationV2Command', resultCodec: 'OrchestrationV2DispatchCommandResult',
    grant: 'session.control', retry: 'same-command-id-and-exact-body',
    evidence: ['command-claim', 'engine-resolution'], secretInput: 'none' },
  { operation: 'secrets.answerRequest', method: 'secrets.answerRequest', mode: 'finite',
    inputCodec: 'SecretRequestAnswerInput', resultCodec: 'Void',
    grant: 'session.control+secret.use', retry: 'same-command-id-and-exact-body',
    evidence: ['command-claim', 'canonical-save', 'engine-resolution', 'transport-offer', 'provider-delivery'],
    secretInput: 'secure-human-capture-or-canonical-reference' },
] as const

export type T3AnswerEvidence = {
  commandId: string
  save: 'not_required' | 'pending' | 'saved' | 'conflict'
  resolution: 'unobserved' | 'resolved' | 'rejected'
  delivery: 'unoffered' | 'offered' | 'provider_observed' | 'unknown' | 'refused'
}

/** Neither a vault save nor an engine resolution is evidence of provider delivery. */
export const assertT3AnswerEvidence = (value: T3AnswerEvidence): void => {
  if (!value.commandId || (value.save === 'pending' || value.save === 'conflict')
    && (value.resolution === 'resolved' || value.delivery !== 'unoffered')) throw new Error('answer_evidence_invalid')
  if (value.delivery === 'provider_observed' && value.resolution !== 'resolved') {
    throw new Error('answer_evidence_invalid')
  }
}
