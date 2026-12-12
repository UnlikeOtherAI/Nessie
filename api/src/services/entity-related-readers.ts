import { canUseTeamSection, selectedTeamIdOf } from '@nessie/db'
import {
  readMessagesPresentingTicket, sqlReaderOf,
  type AnyRelatedSeedReader, type RelatedGroupEntry, type RelatedGroupReader,
} from '@nessie/retrieval'
import {
  CUSTOMER_TICKET_LINK, decodeCompositeEntityId, MESSAGE_PRESENTS_LINK, TICKET_DOCUMENT_LINK,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  admittedTicketCards, documentIsReadable, findAccessibleTask, isUuid, readDocumentLinkedTicketRows,
  type LivePersonDisplayResolver, type PersonTaskActor, type TaskDocumentLinkContext,
} from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

import { customerIsReachable, readCustomerTicketRows } from './comms/customer-tickets.js'
import { personMessageBasisAdmission } from './message-search-basis.js'
import { personAuthorNames, personMessageThreads } from './message-search.js'
import { taskActorFromContext } from './task-labels.js'
import { taskReadableBy, taskViewerOf } from './tasks.js'

/**
 * What `GET /api/v1/messaging/related` reads for a signed-in person
 * (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md): each seed
 * kind's own admission and each group's owner reader. The service in
 * `@nessie/retrieval` knows no kind and no link; every rule below is the
 * owner's, written where the owner's other reads are.
 *
 * - **Document → tickets**: the ticket–document owner (`task-document-links`).
 * - **Customer → tickets**: the Clients owner of `comms_conversation_tickets`.
 * - **Ticket → "Presented in"**: the messages that present it, read through
 *   `entity_links` under the message search's own admission.
 *
 * A reader returns admitted rows with the owner's position and this file draws
 * the cards with the owner's card (`admittedTicketCards`, the message card):
 * no reader here formats a card of its own.
 */

export type PersonRelatedServices = {
  prisma: PrismaClient
  actor: AuthorizedActionContext
  personDisplays: LivePersonDisplayResolver
  /** The knowledge reader context for a document seed; built once per request by the route. */
  documentContext: () => Promise<TaskDocumentLinkContext>
  /** Whether the person may see documents at all (the knowledge policy), asked before any lookup. */
  mayReadDocuments: () => Promise<boolean>
}

const rowsToCards = async (prisma: PrismaClient, rows: readonly { taskId: string; position: string }[]) => {
  const cards = new Map((await admittedTicketCards(prisma, rows.map((row) => row.taskId)))
    .map((card) => [card.ref.id, card]))
  return rows.flatMap((row) => {
    const card = cards.get(row.taskId)
    return card ? [{ card, position: row.position }] : []
  })
}

export const personRelatedSeeds = (services: PersonRelatedServices): AnyRelatedSeedReader[] => {
  const { prisma, actor } = services
  return [
    {
      kind: 'ticket',
      admits: async (_viewer, seed) => {
        if (!isUuid(seed.id) || !(await canUseTeamSection(prisma, actor, 'projects'))) return false
        const task = await findAccessibleTask(prisma, taskActorFromContext(actor) as PersonTaskActor, seed.id)
        return Boolean(task && await taskReadableBy(prisma, taskViewerOf(actor))(task))
      },
    },
    {
      kind: 'document',
      admits: async (_viewer, seed) => isUuid(seed.id) && await services.mayReadDocuments()
        && await documentIsReadable(await services.documentContext(), seed.id),
    },
    {
      kind: 'crm_record',
      admits: async (_viewer, seed) => {
        const parts = decodeCompositeEntityId('crm_record', seed.id)
        return Boolean(parts && await canUseTeamSection(prisma, actor, 'comms')
          && await customerIsReachable(prisma, actor, { provider: parts[0], recordId: parts[2] }))
      },
    },
  ]
}

/** Document tickets: the ticket–document owner's page, each admitted ticket drawn as the one ticket card. */
export const documentTicketsReader = (
  prisma: PrismaClient, documentContext: () => Promise<TaskDocumentLinkContext>,
): RelatedGroupReader<typeof TICKET_DOCUMENT_LINK, 'inverse'> => ({
  link: TICKET_DOCUMENT_LINK, direction: 'inverse',
  read: async ({ seed, take, after }) => {
    const ctx = await documentContext()
    return rowsToCards(prisma, await readDocumentLinkedTicketRows({
      ...ctx,
      isTicketReadable: ctx.isTicketReadable ?? taskReadableBy(prisma, taskViewerOf(ctx.actorContext)),
    }, seed.id, { take, after }))
  },
})

/** A customer's tickets: the Clients owner's page, drawn the same way. */
export const customerTicketsReader = (
  prisma: PrismaClient, actor: AuthorizedActionContext,
): RelatedGroupReader<typeof CUSTOMER_TICKET_LINK, 'forward'> => ({
  link: CUSTOMER_TICKET_LINK, direction: 'forward',
  read: async ({ seed, take, after }) => {
    const parts = decodeCompositeEntityId('crm_record', seed.id)
    return parts ? rowsToCards(prisma,
      await readCustomerTicketRows(prisma, actor, { provider: parts[0], recordId: parts[2] }, { take, after })) : []
  },
})

/** A ticket's "Presented in": messages through `entity_links`, under the message search's own admission. */
export const ticketPresentedInReader = (
  prisma: PrismaClient, actor: AuthorizedActionContext, personDisplays: LivePersonDisplayResolver,
): RelatedGroupReader<typeof MESSAGE_PRESENTS_LINK, 'inverse'> => ({
  link: MESSAGE_PRESENTS_LINK, direction: 'inverse',
  read: async ({ viewer, seed, take, after }) => {
    const reach = { ...viewer, sourceActor: actor }
    const threads = await personMessageThreads(prisma, reach)
    return readMessagesPresentingTicket(sqlReaderOf(prisma), viewer, {
      threads,
      basis: await personMessageBasisAdmission(prisma, reach, threads),
      authorNames: personAuthorNames(prisma, reach, personDisplays),
    }, { ticketId: seed.id, take, after })
  },
})

export const personRelatedReaders = async (services: PersonRelatedServices): Promise<RelatedGroupEntry[]> => {
  const { prisma, actor } = services
  const projects = await canUseTeamSection(prisma, actor, 'projects')
  const sectionOff = { notOffered: 'section_disabled' } as const
  return [
    projects ? documentTicketsReader(prisma, services.documentContext)
      : { link: TICKET_DOCUMENT_LINK, direction: 'inverse', ...sectionOff },
    projects && await canUseTeamSection(prisma, actor, 'comms')
      ? customerTicketsReader(prisma, actor) : { link: CUSTOMER_TICKET_LINK, direction: 'forward', ...sectionOff },
    ticketPresentedInReader(prisma, actor, services.personDisplays),
  ]
}

/** The viewer a related read runs as: the selected team, never ambient context. */
export const relatedViewer = (actor: AuthorizedActionContext) => ({
  organizationId: actor.tenant.organizationId,
  teamId: selectedTeamIdOf(actor.tenant),
  userId: actor.actor.actorId,
})
