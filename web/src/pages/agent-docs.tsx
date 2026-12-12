import type { ReactNode } from 'react'

import { Rich } from '../i18n/rich'

// What the agent guides (/docs/agents, /docs/agent-conversations,
// /docs/agent-automations) and the /agents article are built from: lists of
// whole translated sentences, and the screenshots of the real admin that sit
// beside them (skills/product-docs/SKILL.md). The pictures live in
// `web/public/media/agents/`; their words are in each page's catalog.

type Tags = Record<string, (children: ReactNode) => ReactNode>

export const RichItems = ({ items, tags }: { items: readonly string[]; tags?: Tags }) => (
  <ul>
    {items.map((item) => <li key={item}><Rich tags={tags} text={item} /></li>)}
  </ul>
)

export const RichSteps = ({ items, tags }: { items: readonly string[]; tags?: Tags }) => (
  <ol>
    {items.map((item) => <li key={item}><Rich tags={tags} text={item} /></li>)}
  </ol>
)

const media = (name: string) => `/media/agents/${name}.webp`

/** Every published picture of the agent pages, with its pixel size. */
export const agentMedia = {
  access: { height: 580, src: media('agent-access'), width: 1087 },
  card: { height: 385, src: media('agent-card'), width: 520 },
  create: { height: 800, src: media('new-agent-create'), width: 1280 },
  createPhone: { height: 844, src: media('new-agent-create-phone'), width: 390 },
  memories: { height: 480, src: media('agent-memories'), width: 1280 },
  page: { height: 620, src: media('agent-page'), width: 1280 },
  schedule: { height: 440, src: media('trigger-schedule'), width: 640 },
  settings: { height: 380, src: media('agent-settings'), width: 1087 },
  storeChecks: {
    height: 814,
    narrow: { height: 998, src: media('agent-store-checks-phone'), width: 390 },
    src: media('agent-store-checks'),
    width: 1280,
  },
  team: { height: 505, src: media('specialist-team'), width: 1280 },
  working: { height: 145, src: media('agent-working'), width: 1280 },
} as const

/** A picture narrower than the text column keeps its own width rather than being stretched to fill it. */
export const Narrow = ({ children, width }: { children: ReactNode; width: number }) => (
  <div style={{ maxWidth: width }}>{children}</div>
)
