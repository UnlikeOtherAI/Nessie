import type { TicketWorkNewsEvent, UiLanguage } from '@nessie/schemas'

import { ticketTitleDataSpan } from './ticket-work-card.js'

/**
 * What a ticket's news says, in the language of the person it is for
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "The news").
 * Each language writes whole sentences around the ticket, so the ticket's
 * name takes each sentence's grammar: a title, a ticket without one, or a
 * ticket that moved to a project the reader cannot open (no ticket text).
 */

/** How news names a ticket that moved to a project its reader cannot open: no ticket text. */
export const MOVED_TICKET_PHRASE = 'a ticket that moved to another project'

type NewsTicket = { kind: 'named'; span: string } | { kind: 'untitled' } | { kind: 'moved' }

type NewsLines = Record<TicketWorkNewsEvent, string> & {
  /** The merge, when the reader may open the ticket and the pull request is known. */
  mergedWithLink: (href: string) => string
}

/** Picks the ticket's words: its title, a ticket without one, or one that moved away. */
const pick = (ticket: NewsTicket, named: (span: string) => string, untitled: string, moved: string): string =>
  ticket.kind === 'named' ? named(ticket.span) : ticket.kind === 'untitled' ? untitled : moved

const english = (ticket: NewsTicket): NewsLines => {
  const name = pick(ticket, (span) => span, 'an untitled ticket', MOVED_TICKET_PHRASE)
  return {
    question: `I asked a question on ${name} and I'm waiting for an answer on the ticket.`,
    stuck: `Work on ${name} is stuck until a person looks at it. The ticket says why.`,
    finished: `Finished work on ${name}.`,
    cancelled: `Stopped work on ${name}.`,
    merged: `Finished work on ${name}: its pull request merged.`,
    mergedWithLink: (href) => `Moved ${name} to Done after the [pull request](${href}) merged.`,
  }
}

const czech = (ticket: NewsTicket): NewsLines => {
  // Locative ("na tiketu …") and nominative, each followed by more of the sentence.
  const on = pick(ticket, (span) => `tiketu ${span}`, 'tiketu bez názvu',
    'tiketu, který se přesunul do jiného projektu,')
  const subject = pick(ticket, (span) => span, 'tiket bez názvu', 'tiket, který se přesunul do jiného projektu,')
  return {
    question: `Na ${on} visí moje otázka a odpověď očekávám přímo v tiketu.`,
    stuck: `Práce na ${on} stojí, dokud se na ni nepodívá člověk. Důvod je uvedený v tiketu.`,
    finished: `Práce na ${on} je hotová.`,
    cancelled: `Práce na ${on} je zastavená.`,
    merged: `Práce na ${on} je hotová a pull request byl sloučen.`,
    mergedWithLink: (href) => `Po sloučení [pull requestu](${href}) je ${subject} ve sloupci Hotovo.`,
  }
}

const german = (ticket: NewsTicket): NewsLines => {
  // Dative ("an/bei dem Ticket …") and a sentence-opening nominative, each followed by more of the sentence.
  const at = pick(ticket, (span) => `dem Ticket ${span}`, 'einem Ticket ohne Titel',
    'einem Ticket, das in ein anderes Projekt verschoben wurde,')
  const subject = pick(ticket, (span) => span, 'Ein Ticket ohne Titel',
    'Ein Ticket, das in ein anderes Projekt verschoben wurde,')
  return {
    question: `Ich habe bei ${at} eine Frage gestellt und warte im Ticket auf eine Antwort.`,
    stuck: `Die Arbeit an ${at} hängt, bis sich ein Mensch darum kümmert. Der Grund steht im Ticket.`,
    finished: `Die Arbeit an ${at} ist abgeschlossen.`,
    cancelled: `Die Arbeit an ${at} wurde gestoppt.`,
    merged: `Die Arbeit an ${at} ist abgeschlossen, der Pull Request wurde gemergt.`,
    mergedWithLink: (href) => `${subject} steht nach dem Merge des [Pull Requests](${href}) in der Spalte „Erledigt“.`,
  }
}

const spanish = (ticket: NewsTicket): NewsLines => {
  const name = pick(ticket, (span) => `el ticket ${span}`, 'un ticket sin título', 'un ticket que se movió a otro proyecto')
  const subject = pick(ticket, (span) => span, 'Un ticket sin título', 'Un ticket que se movió a otro proyecto')
  return {
    question: `Hice una pregunta en ${name} y espero la respuesta en el ticket.`,
    stuck: `El trabajo en ${name} está bloqueado hasta que una persona lo revise. El ticket explica el motivo.`,
    finished: `Terminé el trabajo en ${name}.`,
    cancelled: `Detuve el trabajo en ${name}.`,
    merged: `Terminé el trabajo en ${name}: su pull request se fusionó.`,
    mergedWithLink: (href) => `${subject} está en la columna de completados tras la fusión de la [pull request](${href}).`,
  }
}

const french = (ticket: NewsTicket): NewsLines => {
  const name = pick(ticket, (span) => `le ticket ${span}`, 'un ticket sans titre', 'un ticket déplacé vers un autre projet')
  const subject = pick(ticket, (span) => span, 'Un ticket sans titre', 'Un ticket déplacé vers un autre projet')
  return {
    question: `J'ai posé une question sur ${name} et j'attends une réponse dans le ticket.`,
    stuck: `Le travail sur ${name} est bloqué jusqu'à ce qu'une personne s'en occupe. Le ticket en explique la raison.`,
    finished: `J'ai terminé le travail sur ${name}.`,
    cancelled: `J'ai arrêté le travail sur ${name}.`,
    merged: `J'ai terminé le travail sur ${name}\u00a0: sa pull request a été fusionnée.`,
    mergedWithLink: (href) => `${subject} est passé dans la colonne Terminés après la fusion de la [pull request](${href}).`,
  }
}

const italian = (ticket: NewsTicket): NewsLines => {
  // "su" with its article ("sul ticket …").
  const on = pick(ticket, (span) => `sul ticket ${span}`, 'su un ticket senza titolo',
    'su un ticket spostato in un altro progetto')
  const subject = pick(ticket, (span) => span, 'Un ticket senza titolo', 'Un ticket spostato in un altro progetto')
  return {
    question: `Ho fatto una domanda ${on} e aspetto una risposta nel ticket.`,
    stuck: `Il lavoro ${on} è fermo finché una persona non lo esamina. Il motivo è indicato nel ticket.`,
    finished: `Ho completato il lavoro ${on}.`,
    cancelled: `Ho interrotto il lavoro ${on}.`,
    merged: `Ho completato il lavoro ${on}: la sua pull request è stata unita.`,
    mergedWithLink: (href) => `${subject} è nella colonna Completati dopo il merge della [pull request](${href}).`,
  }
}

const WORDING: Record<UiLanguage, (ticket: NewsTicket) => NewsLines> = {
  'en-GB': english,
  'en-US': english,
  cs: czech,
  de: german,
  es: spanish,
  fr: french,
  it: italian,
}

/**
 * What each piece of news says. `title` null with `ticketReadable` false names
 * the ticket only as one that moved away, and a merge then carries no link.
 */
export const ticketWorkNewsText = (input: {
  event: TicketWorkNewsEvent
  title: string | null
  ticketReadable: boolean
  pullRequestUrl: string | null
  language: UiLanguage
}): string => {
  const span = input.ticketReadable ? ticketTitleDataSpan(input.title) : null
  const ticket: NewsTicket = !input.ticketReadable ? { kind: 'moved' } : span ? { kind: 'named', span } : { kind: 'untitled' }
  const lines = WORDING[input.language](ticket)
  return input.event === 'merged' && input.pullRequestUrl && input.ticketReadable
    ? lines.mergedWithLink(input.pullRequestUrl)
    : lines[input.event]
}
