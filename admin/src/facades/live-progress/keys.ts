export const liveProgressKeys = {
  all: ['live-progress'] as const,
  list: (generation: string) => ['live-progress', generation] as const,
}
