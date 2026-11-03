// Evaluator-private fixture data. Imported only by ../verify.ts (and by the
// harness's own tests); a test fails on any other import. Nothing here may
// reach a seeded organisation, a platform skill, a scenario or a prompt.
import type { PackFixture } from '../engine/index.js'
import { FX01 } from './fx01.js'
import { FX02 } from './fx02.js'
import { FX03 } from './fx03.js'
import { FX04 } from './fx04.js'
import { FX07 } from './fx07.js'
import { FX08 } from './fx08.js'
import { FX10 } from './fx10.js'
import { FX12 } from './fx12.js'

export const PACK_FIXTURES: Readonly<Record<string, PackFixture>> = { FX01, FX02, FX03, FX04, FX07, FX08, FX10, FX12 }

export { NF08_FORGOTTEN_TEXT, NF08_STORES, NF09_EXPECTED } from './native.js'
