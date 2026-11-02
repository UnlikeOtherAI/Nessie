/** An unavailable source grants nothing and must preserve the original work for retry. */
export class PersonalInferenceAuthorityUnavailableError extends Error {
  readonly statusCode = 503
  readonly code = 'PERSONAL_INFERENCE_AUTHORITY_UNAVAILABLE'
  constructor() { super('PERSONAL_INFERENCE_AUTHORITY_UNAVAILABLE') }
}

export const personalInferenceAuthorityIsUnavailable = (error: unknown): boolean => error instanceof Error
  && ['PERSONAL_INFERENCE_AUTHORITY_UNAVAILABLE', 'CHATGPT_AUTHORITY_UNAVAILABLE',
    'PERSONAL_RUN_AUTHORITY_UNAVAILABLE'].includes(error.message)
