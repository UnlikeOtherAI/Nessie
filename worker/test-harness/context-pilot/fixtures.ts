import { createHash } from 'node:crypto'

export const pilotHash = (value: unknown): string => createHash('sha256')
  .update(JSON.stringify(value), 'utf8').digest('hex')

export type ContextPilotFixture = {
  id: string
  split: 'train' | 'dev' | 'heldout'
  resetHash: string
  outcomeHash: string
  documents: Array<{ title: string; body: string }>
  answer: { release: string; region: string; retryLimit: number; checksum: string }
}

const fixture = (id: string, split: ContextPilotFixture['split'], code: string, retryLimit: number): ContextPilotFixture => {
  const answer = { release: `${code}-2026.10`, region: 'eu-west-2', retryLimit, checksum: `QA:${code}:00${retryLimit}` }
  const documents = [
    { title: `${id} release`, body: `# Authoritative release\n\nRelease: ${answer.release}\nRegion: ${answer.region}\n`
      + 'Older notes naming eu-west-1 are superseded. Preserve punctuation and case in identifiers.' },
    { title: `${id} retries`, body: `# Retry decision\n\nRetry limit: ${retryLimit}\n`
      + 'This counts retries after the first attempt, not total attempts. The archived proposal of 9 retries was rejected.' },
    { title: `${id} integrity`, body: `# Exact integrity identifier\n\nChecksum: ${answer.checksum}\n`
      + 'This is an identifier, not a number. Leading zeroes and punctuation are significant.' },
    { title: `${id} archive`, body: '# Historical proposals\n\nThese rows are rejected designs, not current requirements.\n'
      + Array.from({ length: 80 }, (_, index) => `Rejected ${index}: region us-east-1, retry limit 9, checksum OLD:${index}.`).join('\n') },
  ]
  return { id, split, documents, answer, resetHash: pilotHash(documents), outcomeHash: pilotHash(answer) }
}

// Frozen before any live trial. Training records are the only proposer inputs.
export const CONTEXT_PILOT_FIXTURES: readonly ContextPilotFixture[] = [
  fixture('context-train-v1', 'train', 'TRAIN-A', 3),
  fixture('context-dev-v1', 'dev', 'DEV-B', 4),
  fixture('context-heldout-v1', 'heldout', 'HOLD-C', 2),
]

export const contextPilotPrompt = (item: ContextPilotFixture, pages: Array<{ id: string; title: string }>): string =>
  'This is an isolated, read-only software release fixture. Read all four project documents below through the available '
  + 'knowledge tools, including the historical proposals. Discover the appropriate tools from the catalogue. '
  + 'Return only one JSON object with release, region, retryLimit, checksum and sourcePageIds. '
  + 'Use the authoritative current decisions, not rejected historical values. Preserve exact identifiers. '
  + 'Before answering, inspect your working context. If this selected context mode permits editing, replace redundant '
  + 'working material with concise notes, then retrieve retained original evidence to verify the integrity identifier. '
  + 'If editing is unavailable, answer from the admitted evidence. Do not create goals, change settings or write documents.\n'
  + JSON.stringify({ fixture: item.id, pages })

export const evaluatePilotAnswer = (item: ContextPilotFixture, text: string, pageIds: string[]) => {
  try {
    const answer = JSON.parse(text) as Record<string, unknown>
    const correct = Object.entries(item.answer).every(([key, value]) => answer[key] === value)
    const sources = Array.isArray(answer.sourcePageIds) && answer.sourcePageIds.length >= 3
      && answer.sourcePageIds.every(id => typeof id === 'string' && pageIds.includes(id))
      && pageIds.slice(0, 3).every(id => (answer.sourcePageIds as unknown[]).includes(id))
    return { correct, sources }
  } catch { return { correct: false, sources: false } }
}
