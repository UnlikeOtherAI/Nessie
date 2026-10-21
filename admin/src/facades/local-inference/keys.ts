export const localInferenceKeys = {
  all: ['local-inference'] as const,
  hosts: ['local-inference', 'hosts'] as const,
  hostsInContext: (contentScope: string | null) => contentScope === null
    ? ['local-inference', 'hosts'] as const : ['local-inference', 'hosts', contentScope] as const,
}
