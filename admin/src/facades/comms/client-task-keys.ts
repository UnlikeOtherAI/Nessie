export const clientTaskKeys = {
  all: ['tasks', 'clients'] as const,
  list: (identity: string, query: string) => ['tasks', 'clients', identity, query] as const,
  detail: (identity: string, id: string) => ['tasks', 'clients', identity, 'detail', id] as const,
  people: (identity: string) => ['client-task-people', identity] as const,
}
