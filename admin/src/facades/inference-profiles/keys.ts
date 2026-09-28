export const inferenceProfileKeys = {
  all: ['inference-profiles'] as const,
  modelSearch: (search: string) => ['inference-profiles', 'model-search', search] as const,
}
