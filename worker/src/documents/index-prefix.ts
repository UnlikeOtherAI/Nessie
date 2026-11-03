import { setTimeout } from 'node:timers/promises'
import type { PrismaClient } from '@prisma/client'
import { DOCUMENT_EXTRACT_TOPIC } from '@nessie/schemas'

export const waitForDocumentPreparation = async (
  prisma: PrismaClient, id: string, signal?: AbortSignal,
): Promise<void> => {
  while (true) {
    signal?.throwIfAborted()
    const row = await prisma.documentExtraction.findUniqueOrThrow({ where: { id } })
    if (row.status === 'ready') return
    const active = await prisma.queueJob.count({ where: { topic: DOCUMENT_EXTRACT_TOPIC,
      idempotencyKey: { startsWith: `document-extract:${id}` }, status: { in: ['pending', 'processing'] } } })
    if (!active) throw new Error(row.error ?? 'Document preparation stopped; retry preparation to continue.')
    await setTimeout(1000, undefined, { signal })
  }
}

/** Same normalize/trim/slice projection as the bounded library index, without buffering the whole extracted file. */
export const readNormalizedDocumentPrefix = async (
  prisma: PrismaClient, extractionId: string, max = 500_000,
): Promise<string> => {
  let output = ''
  let pending = ''
  let previousCr = false
  let previousSpace = false
  let newlines = 0
  const append = (text: string): boolean => {
    for (let character of text) {
      if (previousCr && character === '\n') { previousCr = false; continue }
      previousCr = character === '\r'
      if (previousCr) character = '\n'
      const space = [' ', '\t', '\f', '\v'].includes(character)
      if (space && previousSpace) continue
      previousSpace = space
      if (space) character = ' '
      newlines = character === '\n' ? newlines + 1 : 0
      if (newlines > 2) continue
      if (!character.trim()) {
        if (output.length && pending.length < max - output.length) pending += character
      } else {
        output += `${pending}${character}`.slice(0, max - output.length)
        pending = ''
        if (output.length === max) return true
      }
    }
    return false
  }
  let cursor = 0
  let page: number | null = null
  while (true) {
    const sections = await prisma.documentSection.findMany({ where: { extractionId, sectionIndex: { gte: cursor } },
      orderBy: { sectionIndex: 'asc' }, take: 20 })
    if (!sections.length) return output
    for (const section of sections) {
      if (page !== null && section.pageNumber !== page && append('\n\n')) return output
      page = section.pageNumber
      if (append(section.content)) return output
      cursor = section.sectionIndex + 1
    }
  }
}
