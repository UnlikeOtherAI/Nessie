import type { HomeWidgetDesign } from '@nessie/schemas'
import { z } from 'zod'

const Changes = z.array(z.object({ path: z.string().startsWith('/'), value: z.unknown() })).min(1).max(40)
const REFUSED = new Set(['__proto__', 'constructor', 'prototype'])

type Holder = Record<string, unknown> | unknown[]
const isHolder = (value: unknown): value is Holder => typeof value === 'object' && value !== null

/** Make a designer's changes on a copy. The result is not checked here: the caller parses it. */
export const changeHomeWidgetDesign = (
  design: HomeWidgetDesign, input: unknown,
): { ok: true; design: unknown } | { ok: false; reason: string } => {
  const changes = Changes.safeParse(input)
  if (!changes.success) return { ok: false, reason: 'changes is a list of {path, value}, each path starting with /.' }
  const next: unknown = structuredClone(design)
  for (const change of changes.data) {
    const steps = change.path.slice(1).split('/').map(step => step.replaceAll('~1', '/').replaceAll('~0', '~'))
    const last = steps.pop()!
    let holder: unknown = next
    for (const step of steps) {
      holder = !REFUSED.has(step) && isHolder(holder) && Object.hasOwn(holder, step)
        ? (holder as Record<string, unknown>)[step] : undefined
    }
    if (!isHolder(holder) || REFUSED.has(last)) return { ok: false, reason: `${change.path} is not in the widget.` }
    const removes = change.value === undefined
    if (Array.isArray(holder)) {
      const index = last === '-' ? holder.length : Number(last)
      if (!Number.isInteger(index) || index < 0 || index > holder.length || (removes && index >= holder.length)) {
        return { ok: false, reason: `${change.path} is not in the list.` }
      }
      if (removes) holder.splice(index, 1)
      else holder[index] = change.value
    } else if (removes) delete holder[last]
    else holder[last] = change.value
  }
  return { ok: true, design: next }
}
