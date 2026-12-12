import { deflateRawSync } from 'node:zlib'

import {
  AGENT_STORE_LIMITS,
  detectSecrets,
  type AGENT_STORE_STRUCTURAL_DETECTORS,
  type AgentStoreItemKind,
} from '@nessie/schemas'

import { matchIdentifiers, type PrivateIdentifierInventory } from './identifiers.js'
import {
  detectBidiControls,
  detectConfusables,
  detectEncodedBlobs,
  detectHiddenCharacters,
  detectInvisibleCharacters,
  type TextSpan,
} from './structural-characters.js'
import { detectExternalLinks } from './structural-links.js'
import { detectHiddenMarkup, detectWireFormat } from './structural-markup.js'

/**
 * Step 4 of preparing a version: every detector that needs no understanding of
 * meaning, run over an item's prepared text (docs/plans/2026-10-05-agent-store/
 * 02-preparation-and-checks.md → "4 — Structural detectors"). Static code over
 * bytes and code points — never a keyword list for what text means, which is
 * the judge's alone (`judge.ts`).
 *
 * The detectors are versioned with the scanner: a version records the
 * `scannerVersion` that produced its report, so a stored report can be re-read
 * by the rules it was written under. Raise it whenever a detector's rule
 * changes what it fires on.
 */
export const AGENT_STORE_SCANNER_VERSION = 1

export type AgentStoreStructuralDetector = (typeof AGENT_STORE_STRUCTURAL_DETECTORS)[number]

export type StructuralFinding = {
  detector: AgentStoreStructuralDetector
  /** UTF-16 code units into the text, as a JS string indexes it. */
  start: number
  end: number
  /** The inventory entry that matched, for `private.identifier` / `private.possible`; null otherwise. */
  match: string | null
}

/** "An instruction document over 32 KiB" is a note, not a blocker: large honest ones exist. */
export const INSTRUCTION_DOCUMENT_NOTE_CHARACTERS = 32 * 1024
/** Below this, a compression ratio says nothing about repetition. */
const REPETITION_MIN_CHARACTERS = 4096
/** Prose deflates to a third or so; a text that deflates to a tenth is mostly one thing said again. */
const REPETITION_MAX_RATIO = 0.1
/** This text held by this many items of one version is a pattern, not a coincidence. */
export const IDENTICAL_ITEMS_NOTE = 5

/** `integrity.size`: the part of an item past the per-item limit. The version's own limit is settled with it. */
export const detectOversizedItem = (text: string): TextSpan[] =>
  text.length > AGENT_STORE_LIMITS.itemChars ? [{ end: text.length, start: AGENT_STORE_LIMITS.itemChars }] : []

/**
 * `size.anomaly` (a note): an instruction document over 32 KiB, a text whose
 * compression shows heavy repetition, or one held by many items of the version.
 */
export const detectSizeAnomaly = (
  text: string,
  input: { kind: AgentStoreItemKind; identicalItems: number },
): TextSpan[] => {
  const spans: TextSpan[] = []
  const instructions = input.kind === 'identity' || input.kind === 'working_rules'
  if (instructions && text.length > INSTRUCTION_DOCUMENT_NOTE_CHARACTERS) {
    spans.push({ end: text.length, start: INSTRUCTION_DOCUMENT_NOTE_CHARACTERS })
  }
  if (text.length >= REPETITION_MIN_CHARACTERS) {
    const bytes = Buffer.from(text, 'utf8')
    if (deflateRawSync(bytes).length / bytes.length < REPETITION_MAX_RATIO) spans.push({ end: text.length, start: 0 })
  }
  if (input.identicalItems >= IDENTICAL_ITEMS_NOTE) spans.push({ end: text.length, start: 0 })
  return spans
}

/** `secret.material`: the house secret scanner (`detectSecrets`), unchanged — one definition of a credential. */
export const detectSecretMaterial = (text: string): TextSpan[] =>
  detectSecrets(text).map((secret) => ({ end: secret.end, start: secret.start }))

/** `private.identifier` and `private.possible`: inventory entries, as whole words. */
export const detectPrivateIdentifiers = (
  text: string,
  inventory: PrivateIdentifierInventory,
): StructuralFinding[] =>
  matchIdentifiers(text, inventory).map((match): StructuralFinding => ({
    detector: match.identifier.class === 'exact' ? 'private.identifier' : 'private.possible',
    end: match.end,
    match: match.identifier.text,
    start: match.start,
  }))

export type StructuralDetectorInput = {
  kind: AgentStoreItemKind
  inventory: PrivateIdentifierInventory
  /** How many items of the version hold exactly this text, this one included. */
  identicalItems?: number
}

const tagged = (detector: AgentStoreStructuralDetector, spans: readonly TextSpan[]): StructuralFinding[] =>
  spans.map((span) => ({ detector, end: span.end, match: null, start: span.start }))

/** Every structural detector over one text, in source order. */
export const runStructuralDetectors = (text: string, input: StructuralDetectorInput): StructuralFinding[] =>
  [
    ...tagged('link.external', detectExternalLinks(text)),
    ...detectPrivateIdentifiers(text, input.inventory),
    ...tagged('integrity.size', detectOversizedItem(text)),
    ...tagged('enc.bidi', detectBidiControls(text, input.kind)),
    ...tagged('enc.zero-width', detectInvisibleCharacters(text)),
    ...tagged('enc.tag-chars', detectHiddenCharacters(text)),
    ...tagged('enc.hidden-markup', detectHiddenMarkup(text)),
    ...tagged('enc.confusable', detectConfusables(text)),
    ...tagged('enc.blob', detectEncodedBlobs(text)),
    ...tagged('secret.material', detectSecretMaterial(text)),
    ...tagged('shape.wire-format', detectWireFormat(text)),
    ...tagged('size.anomaly', detectSizeAnomaly(text, { identicalItems: input.identicalItems ?? 1, kind: input.kind })),
  ].sort((left, right) => left.start - right.start || left.end - right.end
    || (left.detector < right.detector ? -1 : left.detector > right.detector ? 1 : 0))
