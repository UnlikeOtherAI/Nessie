export const inferenceProfileKeys = {
  all: ['inference-profiles'] as const,
  offered: ['inference-profiles', 'offered'] as const,
  modelSearch: (search: string) => ['inference-profiles', 'model-search', search] as const,
}
