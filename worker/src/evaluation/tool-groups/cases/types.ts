export type GroupVariant = {
  id: string
  language: string
  phrasing: 'direct' | 'synonym' | 'informal' | 'misspelled' | 'indirect' | 'mixed'
  prompt: string
}

export type GroupCase = {
  id: string
  capabilityId: string
  operationIds: readonly string[]
  variants: readonly GroupVariant[]
  rubric: string
}
