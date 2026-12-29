import { phrases, toolCallLines, turnItemOutputText, type Item } from '../upstream/t3.js'
import { pathsIn, type Named } from './paths'
import type { Words } from './words'

/** What an opened tool row shows under itself. `prose` is Markdown, the rest is code. */
export type WorkDetail = {
  readonly prose?: string
  readonly command?: string
  readonly args?: ReadonlyArray<{ readonly key: string; readonly text: string }>
  readonly output?: string
  readonly exit?: number
} & Named
const spoken = (prose: string): WorkDetail => ({ prose, ...pathsIn(prose) })
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

export const workDetail = (item: Item, { say }: Words): WorkDetail => {
  if (item.type === 'reasoning') return spoken(textOf(item['text']))
  if (item.type === 'file_change') return { output: textOf(item['diffStr']) || textOf(item['fileName']) }
  if (item.type === 'todo_list') {
    const steps = Array.isArray(item['steps']) ? item['steps'] as Array<{ text?: string; status?: string }> : []
    return spoken(steps.map(({ status, text }) => `- [${status === 'completed' ? 'x' : ' '}] ${text ?? ''}`).join('\n'))
  }
  const call = item.type === 'command_execution' ? toolCallLines({ command: textOf(item['input']) })
    : item.type === 'dynamic_tool' ? toolCallLines({ args: item['input'] })
      : item.type === 'file_search' ? toolCallLines({ args: { pattern: item['pattern'] } })
        : item.type === 'web_search'
          ? toolCallLines({ args: { query: (item['patterns'] as string[] | undefined)?.join(', ') } }) : null
  const exit = item['exitCode']
  const output = turnItemOutputText(item) ?? (call ? say(phrases.noOutput())
    : textOf(item['summary']) || textOf(item['message']) || JSON.stringify(item, null, 2))
  return {
    ...(call?.command ? { command: call.command } : {}),
    ...(call?.args ? { args: call.args.map(({ key, text }) => ({ key, text })) }
      : call?.argsText ? { args: [{ key: '', text: call.argsText }] } : {}),
    output, ...(typeof exit === 'number' && exit !== 0 ? { exit } : {}),
  }
}
