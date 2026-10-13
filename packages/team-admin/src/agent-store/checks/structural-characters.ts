import { detectInstructionBidiControls } from '@nessie/runtime'
import type { AgentStoreItemKind } from '@nessie/schemas'

export {
  BLOB_MIN_CHARACTERS, detectConfusables, detectEncodedBlobs, detectHiddenCharacters, detectInvisibleCharacters,
  type InstructionTextSpan as TextSpan,
} from '@nessie/runtime'

/** Agent Store decides which of its item kinds are instruction positions. */
export const INSTRUCTION_POSITION_KINDS: ReadonlySet<AgentStoreItemKind> = new Set([
  'identity', 'working_rules', 'checklist', 'schedule', 'listing',
])
export const detectBidiControls = (text: string, kind: AgentStoreItemKind) =>
  detectInstructionBidiControls(text, INSTRUCTION_POSITION_KINDS.has(kind))
