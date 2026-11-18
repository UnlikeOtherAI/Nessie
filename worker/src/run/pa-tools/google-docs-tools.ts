import {
  appendGoogleDocText,
  createGoogleDoc,
  readGoogleDoc,
  readGooglePresentation,
} from '@nessie/comms-google'
import type { GoogleCapabilityId } from '@nessie/schemas'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { loadGoogleCredential, recordGoogleRead, resolveGoogleActingUserId } from './google-access.js'
import { googleFetch } from './google-fetch.js'
import {
  callGoogle,
  fileIdFrom,
  textLines,
  type GoogleFileProduct,
  type GoogleFileToolDependencies,
} from './google-file-common.js'

/**
 * Google Docs and Slides: read a document or a presentation as text, create a
 * document, add text to one. Each names its own capability, so a person can
 * let an agent read the Docs they link to without granting Drive.
 *
 * The two writes reach this handler only after the person approved the exact
 * call (`requiresApproval`; the approval binds these arguments), so the text
 * written is the text they saw.
 */

/** Text a single approval card shows in full; a longer write is split into several approvals. */
export const GOOGLE_WRITE_TEXT_MAX_CHARS = 20_000

const ReadSchema = z.object({
  offset: z.number().optional(),
  limit: z.number().optional(),
}).strict()

const DocumentReadSchema = ReadSchema.extend({ document: z.string().min(1).max(2000) }).strict()
const PresentationReadSchema = ReadSchema.extend({ presentation: z.string().min(1).max(2000) }).strict()
const CreateSchema = z.object({
  title: z.string().trim().min(1).max(300),
  text: z.string().max(GOOGLE_WRITE_TEXT_MAX_CHARS).optional(),
}).strict()
const AppendSchema = z.object({
  document: z.string().min(1).max(2000),
  text: z.string().min(1).max(GOOGLE_WRITE_TEXT_MAX_CHARS),
}).strict()

/** The owner's credential for one capability, their scope recorded before Google is asked anything. */
const access = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: GoogleCapabilityId,
  product: GoogleFileProduct,
  dependencies: GoogleFileToolDependencies,
) => {
  const userId = resolveGoogleActingUserId(context)
  const credential = await (dependencies.credentialFor ?? loadGoogleCredential)(context, capabilityId, userId)
  recordGoogleRead(context, credential.ownerUserId)
  return {
    fetchImpl: dependencies.fetchImpl ?? googleFetch,
    scope: { capabilityId, ownerUserId: credential.ownerUserId, product },
    token: credential.credential.accessToken,
  }
}

export const runGoogleDocsReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = DocumentReadSchema.parse(input)
  const documentId = fileIdFrom(args.document, 'Google Doc')
  const docs = await access(context, 'docs.read', 'docs', dependencies)
  const document = await callGoogle(context, docs.scope, () => readGoogleDoc(docs.fetchImpl, docs.token, documentId))
  return {
    inputSummary: `document=${documentId}`,
    outputPreview: [`Google Doc: ${document.title || documentId}`, ...await textLines(context, document.text, args)]
      .join('\n'),
    toolName: 'google_docs_read',
  }
}

export const runGoogleDocsCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = CreateSchema.parse(input)
  const docs = await access(context, 'docs.write', 'docs', dependencies)
  const created = await callGoogle(context, docs.scope, () => createGoogleDoc(docs.fetchImpl, docs.token, args))
  return {
    inputSummary: `title=${args.title}`,
    outputPreview: JSON.stringify({ created: true, ...created }),
    toolName: 'google_docs_create',
  }
}

export const runGoogleDocsAppendTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = AppendSchema.parse(input)
  const documentId = fileIdFrom(args.document, 'Google Doc')
  const docs = await access(context, 'docs.write', 'docs', dependencies)
  const appended = await callGoogle(context, docs.scope, () =>
    appendGoogleDocText(docs.fetchImpl, docs.token, { documentId, text: args.text }))
  return {
    inputSummary: `document=${documentId}`,
    outputPreview: JSON.stringify({ appended: true, characters: args.text.length, ...appended }),
    toolName: 'google_docs_append',
  }
}

export const runGoogleSlidesReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = PresentationReadSchema.parse(input)
  const presentationId = fileIdFrom(args.presentation, 'Google Slides presentation')
  const slides = await access(context, 'slides.read', 'slides', dependencies)
  const deck = await callGoogle(context, slides.scope, () =>
    readGooglePresentation(slides.fetchImpl, slides.token, presentationId))
  return {
    inputSummary: `presentation=${presentationId}`,
    outputPreview: [
      `Google Slides: ${deck.title || presentationId} (${deck.slideCount} slides)`,
      ...await textLines(context, deck.text, args),
    ].join('\n'),
    toolName: 'google_slides_read',
  }
}
