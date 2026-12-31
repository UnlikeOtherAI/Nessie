import {
  HOME_WIDGET_LIMITS, HomeWidgetDesignSchema, type HomeWidgetContent, type HomeWidgetDesign, type HomeWidgetDesignBody,
} from '@nessie/schemas'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import type { ModelClient } from '@nessie/runtime'
import type { FastifyReply } from 'fastify'
import { z } from 'zod'

import type { McpToolContext } from '../../mcp/tool-context.js'
import { openEventStream, runToolRounds, streamModelTurn, writeSseEvent, type ChatLoopMessage, type ChatToolCall,
  type ChatUsageContext } from '../chat-tool-loop.js'
import { reportDesignerEmptyAnswer, reportDesignerFailure } from '../designer.js'
import { changeHomeWidgetDesign } from './design-changes.js'
import { homeWidgetTapProblems } from './taps.js'
import { HOME_WIDGET_DESIGNER_GUIDE, HOME_WIDGET_DESIGNER_TOOLS, homeWidgetDataList } from './designer-guide.js'
import type { HomeWidgetReader } from './reader.js'
import type { HomeWidgetClock } from './values.js'

/** What one tool answer may take of the conversation. */
const ANSWER_CHARACTERS = 14_000

/** The answer with its lists shortened until it fits: a cut in the middle of JSON would hide the shape. */
export const readableAnswer = (answer: unknown): string => {
  const shorten = (value: unknown, items: number, text: number): unknown => {
    if (typeof value === 'string') return value.length > text ? `${value.slice(0, text)}…` : value
    if (Array.isArray(value)) {
      const kept = value.slice(0, items).map(item => shorten(item, items, text))
      return value.length > items ? [...kept, `… ${value.length - items} more`] : kept
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shorten(inner, items, text)]))
    }
    return value
  }
  for (const [items, text] of [[8, 400], [4, 160], [2, 80], [1, 40]] as const) {
    const written = JSON.stringify(shorten(answer, items, text)) ?? 'null'
    if (written.length <= ANSWER_CHARACTERS) return written
  }
  return JSON.stringify(shorten(answer, 1, 40)).slice(0, ANSWER_CHARACTERS)
}

const argumentsOf = (call: ChatToolCall): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(call.argsBuffer.trim() || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  } catch { return null }
}

const issuesOf = (error: z.ZodError): string => error.issues.slice(0, 12)
  .map(issue => `/${issue.path.join('/')}: ${issue.message}`).join('\n')

export type HomeWidgetDesignerDeps = {
  reader: HomeWidgetReader
  context: McpToolContext
  clock: HomeWidgetClock
  modelClient: ModelClient
  usageContext: ChatUsageContext
  /** Paint the background, or say why it could not be. */
  drawPicture: (scene: string) => Promise<{ ok: true; jpeg: Buffer } | { ok: false; reason: string }>
}

/** What an Android Home Screen shows differently. It keeps a picture of the widget, not a running view. */
const ANDROID_NOTE = 'This person has an Android phone. There relative and timer both show whole minutes, hours or days '
  + 'and are renewed every few minutes; to say exactly when, use time. Links work in every size, small too.'

/**
 * The chat beside a widget (docs/standards/home-widgets.md): the designers'
 * shared loop, with tools that read this person's data and set the design.
 *
 * Events beside the loop's own: `activity` says what is being read or drawn,
 * `picture` carries the painted background, `widget` the checked design with
 * its first live values. Nothing is stored here: the phone keeps the design.
 */
export const streamHomeWidgetDesigner = async (
  reply: FastifyReply, input: HomeWidgetDesignBody, deps: HomeWidgetDesignerDeps, corsHeaders: Record<string, string>,
): Promise<void> => {
  const { reader, context, clock, modelClient, usageContext } = deps
  let design: HomeWidgetDesign | undefined = input.design
  let hasPicture = input.hasPicture
  let changed = false
  openEventStream(reply, corsHeaders)

  const messages: ChatLoopMessage[] = [
    { role: 'system', content: `${HOME_WIDGET_DESIGNER_GUIDE}\n\n${homeWidgetDataList(reader.tools)}` },
    { role: 'system', content: [
      `It is ${clock.now.toISOString()} in ${clock.timeZone}. The app is in ${input.language}.`,
      ...(input.platform === 'android' ? [ANDROID_NOTE] : []),
      design ? `The widget now, to change as the person asks:\n${JSON.stringify(design)}` : 'There is no widget yet.',
      hasPicture ? 'It has a background picture, which a picture layer shows.' : 'It has no background picture yet.',
    ].join('\n') },
    ...input.messages,
  ]

  const settle = async (candidate: unknown): Promise<string> => {
    const parsed = HomeWidgetDesignSchema.safeParse(candidate)
    if (!parsed.success) return `Not set. Correct these and send it again:\n${issuesOf(parsed.error)}`
    if (JSON.stringify(parsed.data).length > HOME_WIDGET_LIMITS.documentBytes) {
      return 'Not set: the design is too large. Simplify its drawings.'
    }
    if (!hasPicture && parsed.data.background.layers?.some(layer => layer.type === 'picture')) {
      return 'Not set: there is no picture yet. Call picture_draw first, or use a drawing.'
    }
    const { content, problems } = await reader.read(context, parsed.data.data, clock)
    // A read that is written wrong would never work; one the person has no access to, or that is down now, might.
    const wrong = Object.entries(problems).filter(([id]) => content.sources[id]?.error === 'changed')
    if (wrong.length) return `Not set. The data could not be read:\n${wrong.map(([id, why]) => `${id}: ${why}`).join('\n')}`
    const taps = homeWidgetTapProblems(parsed.data, content)
    if (taps.length) return `Not set. These taps would open nothing:\n${taps.join('\n')}`
    design = parsed.data
    changed = true
    writeSseEvent(reply, 'widget', { design, content } satisfies { design: HomeWidgetDesign; content: HomeWidgetContent })
    const others = Object.entries(problems)
    return [`Set. The values it shows now: ${readableAnswer(content.sources)}`,
      ...(others.length ? [`Not read just now: ${others.map(([id, why]) => `${id} (${why})`).join(', ')}. Tell the person.`] : []),
    ].join('\n')
  }

  const answer = async (call: ChatToolCall): Promise<string> => {
    const args = argumentsOf(call)
    if (!args) return 'The arguments are not a JSON object.'
    if (call.name === 'data_describe') {
      const names = Array.isArray(args.tools) ? args.tools.map(String).slice(0, 6) : []
      return JSON.stringify(names.map(name => {
        const found = reader.tools.get(name)
        return found ? { name, description: found.tool.description,
          arguments: toJsonSchemaCompat(z.object(found.tool.inputSchema), { strictUnions: true, pipeStrategy: 'input' }) }
          : { name, error: 'There is no read tool with this name.' }
      }))
    }
    if (call.name === 'data_read') {
      const name = String(args.tool ?? '')
      writeSseEvent(reply, 'activity', { kind: 'read', tool: name })
      const read = await reader.ask(context, { tool: name,
        arguments: args.arguments && typeof args.arguments === 'object' ? args.arguments as Record<string, unknown> : {} }, clock)
      return read.ok ? readableAnswer(read.answer) : `Not read: ${read.reason}`
    }
    if (call.name === 'picture_draw') {
      writeSseEvent(reply, 'activity', { kind: 'picture' })
      const drawn = await deps.drawPicture(String(args.scene ?? '').slice(0, 3_000))
      if (!drawn.ok) return `No picture: ${drawn.reason} Use a drawing instead, and tell the person.`
      hasPicture = true
      changed = true
      writeSseEvent(reply, 'picture', { mime: 'image/jpeg', data: drawn.jpeg.toString('base64') })
      return 'The picture is ready. Show it with a picture layer.'
    }
    if (call.name === 'widget_set') {
      writeSseEvent(reply, 'activity', { kind: 'design' })
      return settle(args.design)
    }
    if (call.name === 'widget_change') {
      if (!design) return 'There is no widget to change. Use widget_set.'
      const next = changeHomeWidgetDesign(design, args.changes)
      return next.ok ? settle(next.design) : `Not changed: ${next.reason}`
    }
    return 'There is no such tool.'
  }

  try {
    const { hasText } = await runToolRounds({
      messages,
      gone: () => reply.raw.destroyed,
      turn: () => streamModelTurn(reply, {
        messages, model: usageContext.model, modelClient, usageContext,
        streams: () => false,
        tools: HOME_WIDGET_DESIGNER_TOOLS,
      }),
      answers: () => true,
      answer,
    })
    if (!hasText && !changed) reportDesignerEmptyAnswer(reply, 'home-widget')
  } catch (error) {
    reportDesignerFailure(reply, error, 'home-widget')
  }
  writeSseEvent(reply, 'done', {})
  reply.raw.end()
}
