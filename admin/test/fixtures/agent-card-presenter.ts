import type { PresentedAgentCardBlock } from '@nessie/schemas'
import { createAgentCardSurface, type CardFrame } from '../../src/components/features/channels/agent-card-surface.ts'

const words = { provided: 'Provided', notProvided: 'Not provided' }
export const frame: CardFrame = { title: 'Plan', status: { label: 'Open', tone: 'accent' }, signIn: true,
  brand: true, error: true, review: true, portrait: false, announceReceipt: false,
  buttons: [{ command: 'respond', key: 'approve', label: 'Approve', disabled: false, style: 'primary' }] }
export const choice = { type: 'choice', key: 'days', label: 'Which days?', mode: 'multiple',
  options: [{ label: 'Monday', value: 'm', description: 'First day' }, { label: 'Friday', value: 'f' }] } as const
export const blocks: PresentedAgentCardBlock[] = [
  { type: 'text', markdown: '**Draft**' },
  { type: 'fields', items: [{ label: 'Room', value: 'Library' }] },
  { type: 'chips', label: 'Guests', items: ['Ada', 'Lee'] },
  { type: 'details', summary: 'Travel', blocks: [{ type: 'link', label: 'Map', href: 'https://example.com' }] },
  { type: 'image', attachmentId: '559f4870-88cf-497d-bc67-3bb54f9c57b2', alt: 'Library', caption: 'East door' },
  { type: 'secret', key: 'credential', label: 'Code', destinationLabel: 'example.com', delivery: 'page' },
  { type: 'portrait', styles: ['photo'], locked: true },
  { type: 'diagram', nodes: [{ id: 'planner', label: 'Planner', kind: 'agent', status: 'ready', detail: 'Available' }], edges: [] },
  { ...choice, options: [...choice.options] },
]
export const make = (changes: Partial<Parameters<typeof createAgentCardSurface>[1]> = {}, chrome?: CardFrame) =>
  createAgentCardSurface('agent-card/example', { blocks, disabled: false, settled: false, quickChoiceKey: null,
    values: { days: ['m'], credential: 'PRIVATE' }, ownAnswers: { days: 'Sunday', credential: 'PRIVATE' },
    providedSecretKeys: ['credential'], ...changes }, words, chrome)
