const root = ['policy-rules'] as const
export const policyKeys = { all: root, rules: root, page: [...root, 'page'] as const }
