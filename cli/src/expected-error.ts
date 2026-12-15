export class CliExpectedError extends Error {}

export const isMissingExecutable = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT'
