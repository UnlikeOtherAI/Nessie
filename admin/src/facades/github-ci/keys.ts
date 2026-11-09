export const githubCiKeys = {
  all: ['github-ci'] as const,
  connection: ['github-ci', 'connection'] as const,
  repositories: (query: string) => ['github-ci', 'repositories', query] as const,
  report: (repositories: string[], perRepository: number, sort: string) =>
    ['github-ci', 'report', repositories, perRepository, sort] as const,
}
