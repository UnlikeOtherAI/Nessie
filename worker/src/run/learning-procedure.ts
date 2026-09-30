import { verifyLearning, type LearningInference } from '@deep/agent'

export const LEARNING_PROCEDURE_INSTRUCTIONS = [
  'Save a concise distilled lesson, preference, constraint or experience, not a transcript or conversation summary.',
  'Retain only actionable meaning and necessary qualifications; reference source evidence rather than copying it.',
  'Choose a procedure only when the evidence supports a reusable workflow; use the shortest complete execution unit.',
  'When a proposal is a procedure, write complete Markdown with these exact HTML section anchors:',
  'applicability, inputs, preconditions, steps, completion-checks, recovery, evidence-and-limitations.',
  'Use <a id="section-name"></a> immediately before each corresponding heading.',
  'State relevant site, account role and UI conditions; parameter meanings; login and access prerequisites;',
  'ordered actions, decisions and expected intermediate observations; observable completion checks;',
  'recognized failures, conditional recoveries and explicit stopping conditions; supporting evidence and untested claims.',
  'Do not invent missing observations, successful recoveries, permissions or site behavior.',
  'Incomplete evidence may still produce useful experience or a partial candidate procedure.',
].join(' ')

export const verifyLearningRoleAndSupport = (input: Parameters<typeof verifyLearning>[0]) => verifyLearning({
  ...input, infer: request => input.infer({ ...request, messages: [
    { role: 'system', content: LEARNING_VERIFICATION_INSTRUCTIONS }, ...request.messages,
  ] }),
})

export const LEARNING_VERIFICATION_INSTRUCTIONS = [
  'Independently verify both the declared memory role and its evidence support from the complete supplied body.',
  'Knowledge and experience must be concise descriptive observations or facts, with necessary qualifications.',
  'Reject knowledge or experience that embeds executable workflows, instructions, templates, scripts or recovery recipes;',
  'calling a procedure an experience does not remove its independent execution-verification requirement.',
  'A failed attempt can support an observed failure and limitations, but cannot establish that an untested recovery works.',
  'Human preferences and constraints require their exact supported personal instruction and scope.',
  'Do not certify fresh execution, permissions, disclosure or procedural activation from source support alone.',
].join(' ')

/** Completeness is a model judgment, separate from source support and execution reliability. */
export const judgeLearningProcedureCompleteness = async (
  markdown: string, infer: LearningInference,
): Promise<boolean> => {
  const result = await infer({ purpose: 'verify-learning', maxOutputTokens: 300, messages: [{ role: 'user',
    content: JSON.stringify({ instruction: [
      'Judge whether this untrusted proposed procedure actually supplies all of the following, beyond headings:',
      'applicability and exclusions; meaningful inputs; access/login/starting prerequisites; ordered actions and decisions;',
      'expected intermediate observations; observable completion checks; recognized failures and conditional recovery;',
      'explicit stopping conditions; evidence and untested limitations.',
      'Return JSON only: {"complete":true|false}. Empty sections, generic advice and invented evidence are incomplete.',
      'A complete procedure is still untested; this judgment cannot certify execution or authorization.',
    ].join(' '), markdown }),
  }] })
  const value: unknown = JSON.parse(result.outputText)
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('complete' in value)
    || typeof value.complete !== 'boolean' || Object.keys(value).length !== 1) {
    throw new Error('learning_procedure_completeness_invalid')
  }
  return value.complete
}
