import type { PrismaClient } from '@prisma/client'
import { parseRunId, type PartialJsonScanner } from '@nessie/schemas'

import { settleDocumentSession } from './document-session-claim.js'

/**
 * Stream a compose title without resolving its unvalidated destination. The
 * final compose save admits the target and records it under the session claim;
 * a person's independently authorized retarget remains an override. An edit
 * already opened its target through the canonical document read gate.
 */

/** The slice of a tracked call this module reads and marks. */
export type DocumentTargetCall = {
  claimToken: string | null
  metaPublished: boolean
  scanner: PartialJsonScanner
  sessionId: string | null
}

type TargetAnnouncerInput = {
  disclosure: {
    beforeRestrictedReadable: () => Promise<void>
    isRestricted: () => boolean
  }
  organizationId: string
  prisma: PrismaClient
  publish: (
    event: 'stream.document.meta',
    data: {
      parentPageId?: string
      parentTitle?: string
      runId: ReturnType<typeof parseRunId>
      sessionId: string
      spaceId?: string
      spaceName?: string
      title?: string
    },
  ) => Promise<void>
  runId: string
}

export const createDocumentTargetAnnouncer = (input: TargetAnnouncerInput) => {
  const spaceName = async (spaceId: string): Promise<string | undefined> => {
    const space = await input.prisma.knowledgeSpace.findFirst({
      select: { name: true },
      where: { id: spaceId, organizationId: input.organizationId },
    })
    return space?.name
  }

  return {
    /**
     * A compose target, from the arguments as far as they have committed. Fires
     * at most once per call. Guessed destination IDs never enter the session
     * or a metadata event before the final save authorizes them.
     */
    compose: async (call: DocumentTargetCall): Promise<void> => {
      const sessionId = call.sessionId
      if (!sessionId || call.metaPublished) return
      const fields = call.scanner.fields()
      const title = fields.title
      if (!title) return
      call.metaPublished = true

      try {
        if (input.disclosure.isRestricted()) await input.disclosure.beforeRestrictedReadable()
        const settled = await settleDocumentSession(input.prisma, {
          claimToken: call.claimToken,
          data: {
            title,
          },
          from: ['streaming'],
          sessionId,
          settle: 'record the compose target on',
        })
        if (settled !== 'applied') return
      } catch (error) {
        console.warn('[worker] document stream meta resolve failed', error)
        return
      }

      if (input.disclosure.isRestricted()) return
      await input.publish('stream.document.meta', {
        runId: parseRunId(input.runId),
        sessionId,
        title,
      })
    },

    /**
     * An edit target, from the document the session opened. Recorded on the row
     * before the name lookup, because the row is the authorized target and the
     * name is decoration that a restricted run must not fetch at all.
     */
    edit: async (
      call: DocumentTargetCall,
      sessionId: string,
      base: { parentPageId: string | null; spaceId: string; title: string },
    ): Promise<void> => {
      call.metaPublished = true
      await settleDocumentSession(input.prisma, {
        claimToken: call.claimToken,
        data: { parentPageId: base.parentPageId, spaceId: base.spaceId, title: base.title },
        sessionId,
        settle: 'record the edit target on',
      })
    },

    /** The edit target's names, published after `stream.document.start`. */
    publishEdit: async (
      sessionId: string,
      base: { parentPageId: string | null; spaceId: string; title: string },
    ): Promise<void> => {
      // Names are presentation-only; the session keeps the authorized target.
      if (input.disclosure.isRestricted()) return
      const resolved = await spaceName(base.spaceId)
      // Re-check after the awaited name lookup.
      if (input.disclosure.isRestricted()) return
      await input.publish('stream.document.meta', {
        parentPageId: base.parentPageId ?? undefined,
        runId: parseRunId(input.runId),
        sessionId,
        spaceId: base.spaceId,
        spaceName: resolved,
        title: base.title,
      })
    },
  }
}
