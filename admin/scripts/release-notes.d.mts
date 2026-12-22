export type ReleaseNote = {
  schema: 1
  audience: 'system' | 'ios' | 'android' | 'internal'
  id: string
  date: string
  title: string
  changes: string[]
  pullRequest?: number
}
export function readReleaseNotes(directory: string): Promise<ReleaseNote[]>
