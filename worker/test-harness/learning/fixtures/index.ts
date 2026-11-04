import { createMcpToolNameAllocator } from '../../../src/run/mcp-tool-names.js'
import { NF01 } from './nf-01.js'
import { NF02 } from './nf-02.js'
import { NF03 } from './nf-03.js'
import { NF04 } from './nf-04.js'
import { NF05 } from './nf-05.js'
import { NF06 } from './nf-06.js'
import { NF07 } from './nf-07.js'
import { NF08 } from './nf-08.js'
import { NF09 } from './nf-09.js'
import { NF12 } from './nf-12.js'
import type { LearningFixture, WorldTool } from './types.js'

export type { EpisodeCall, HeldOutTask, LearningEpisode, LearningFixture, ReaderScript, ReaderScripts,
  ReaderStep, WorldTool } from './types.js'

/** The first fixtures of evals.md, in catalogue order. */
export const LEARNING_FIXTURES: readonly LearningFixture[] = [
  NF01, NF02, NF03, NF04, NF05, NF06, NF07, NF08, NF09, NF12,
]

export const fixtureById = (id: string): LearningFixture => {
  const fixture = LEARNING_FIXTURES.find((candidate) => candidate.id === id)
  if (!fixture) throw new Error(`Unknown learning fixture ${id}; known: ${LEARNING_FIXTURES.map((f) => f.id).join(', ')}`)
  return fixture
}

/** The name the run's toolset gives a world tool: the one allocator `buildMcpToolset` uses, nothing managed. */
export const exposedToolName = (tool: Pick<WorldTool, 'name'> | string): string =>
  createMcpToolNameAllocator(new Set())(typeof tool === 'string' ? tool : tool.name, false)

/** An expert skill names the same operations the real connector exposes. */
export const exposedGoldProcedure = (fixture: LearningFixture): string =>
  (fixture.world?.tools ?? []).reduce((text, tool) => text.replaceAll(tool.name, exposedToolName(tool.name)),
    fixture.goldProcedure)
