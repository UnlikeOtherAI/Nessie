import assert from 'node:assert/strict'
import test from 'node:test'

import type { TicketWorkNewsEvent, UiLanguage } from '@nessie/schemas'

import { MOVED_TICKET_PHRASE, ticketWorkNewsText } from '../src/ticket-work-news.js'

/**
 * A ticket's news in the language of the person it is for
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "The news"):
 * every line, the moved ticket included, is written in that language, and
 * English reads as it always has.
 */

const PR = 'https://example.test/pr/7'
const text = (language: UiLanguage, event: TicketWorkNewsEvent, ticket: 'named' | 'untitled' | 'moved',
  pullRequestUrl: string | null = null) => ticketWorkNewsText({ event, language, pullRequestUrl,
  title: ticket === 'named' ? 'Fix login' : null, ticketReadable: ticket !== 'moved' })

test('English news is unchanged, for a titled ticket, an untitled one and one that moved away', () => {
  for (const language of ['en-GB', 'en-US'] as const) {
    assert.deepEqual([
      text(language, 'question', 'named'), text(language, 'stuck', 'named'), text(language, 'finished', 'named'),
      text(language, 'cancelled', 'named'), text(language, 'merged', 'named'), text(language, 'merged', 'named', PR),
    ], [
      'I asked a question on `Fix login` and I\'m waiting for an answer on the ticket.',
      'Work on `Fix login` is stuck until a person looks at it. The ticket says why.',
      'Finished work on `Fix login`.',
      'Stopped work on `Fix login`.',
      'Finished work on `Fix login`: its pull request merged.',
      `Moved \`Fix login\` to Done after the [pull request](${PR}) merged.`,
    ])
    assert.equal(text(language, 'finished', 'untitled'), 'Finished work on an untitled ticket.')
    assert.equal(text(language, 'finished', 'moved'), `Finished work on ${MOVED_TICKET_PHRASE}.`)
    assert.equal(text(language, 'merged', 'moved', PR), `Finished work on ${MOVED_TICKET_PHRASE}: its pull request merged.`,
      'a ticket the reader cannot open carries no link')
  }
})

test('Czech and German news says every event in their language, for a readable ticket and one that moved away', () => {
  assert.deepEqual([
    text('cs', 'question', 'named'), text('cs', 'stuck', 'named'), text('cs', 'finished', 'named'),
    text('cs', 'cancelled', 'named'), text('cs', 'merged', 'named'), text('cs', 'merged', 'named', PR),
  ], [
    'Na tiketu `Fix login` visí moje otázka a odpověď očekávám přímo v tiketu.',
    'Práce na tiketu `Fix login` stojí, dokud se na ni nepodívá člověk. Důvod je uvedený v tiketu.',
    'Práce na tiketu `Fix login` je hotová.',
    'Práce na tiketu `Fix login` je zastavená.',
    'Práce na tiketu `Fix login` je hotová a pull request byl sloučen.',
    `Po sloučení [pull requestu](${PR}) je \`Fix login\` ve sloupci Hotovo.`,
  ])
  assert.deepEqual([
    text('cs', 'question', 'moved'), text('cs', 'stuck', 'moved'), text('cs', 'finished', 'moved'),
    text('cs', 'cancelled', 'moved'), text('cs', 'merged', 'moved', PR),
  ], [
    'Na tiketu, který se přesunul do jiného projektu, visí moje otázka a odpověď očekávám přímo v tiketu.',
    'Práce na tiketu, který se přesunul do jiného projektu, stojí, dokud se na ni nepodívá člověk. '
      + 'Důvod je uvedený v tiketu.',
    'Práce na tiketu, který se přesunul do jiného projektu, je hotová.',
    'Práce na tiketu, který se přesunul do jiného projektu, je zastavená.',
    'Práce na tiketu, který se přesunul do jiného projektu, je hotová a pull request byl sloučen.',
  ])
  assert.deepEqual([
    text('de', 'question', 'named'), text('de', 'stuck', 'named'), text('de', 'finished', 'named'),
    text('de', 'cancelled', 'named'), text('de', 'merged', 'named'), text('de', 'merged', 'named', PR),
  ], [
    'Ich habe bei dem Ticket `Fix login` eine Frage gestellt und warte im Ticket auf eine Antwort.',
    'Die Arbeit an dem Ticket `Fix login` hängt, bis sich ein Mensch darum kümmert. Der Grund steht im Ticket.',
    'Die Arbeit an dem Ticket `Fix login` ist abgeschlossen.',
    'Die Arbeit an dem Ticket `Fix login` wurde gestoppt.',
    'Die Arbeit an dem Ticket `Fix login` ist abgeschlossen, der Pull Request wurde gemergt.',
    `\`Fix login\` steht nach dem Merge des [Pull Requests](${PR}) in der Spalte „Erledigt“.`,
  ])
  assert.deepEqual([
    text('de', 'question', 'moved'), text('de', 'stuck', 'moved'), text('de', 'finished', 'moved'),
    text('de', 'cancelled', 'moved'), text('de', 'merged', 'moved', PR),
  ], [
    'Ich habe bei einem Ticket, das in ein anderes Projekt verschoben wurde, eine Frage gestellt und warte im '
      + 'Ticket auf eine Antwort.',
    'Die Arbeit an einem Ticket, das in ein anderes Projekt verschoben wurde, hängt, bis sich ein Mensch darum '
      + 'kümmert. Der Grund steht im Ticket.',
    'Die Arbeit an einem Ticket, das in ein anderes Projekt verschoben wurde, ist abgeschlossen.',
    'Die Arbeit an einem Ticket, das in ein anderes Projekt verschoben wurde, wurde gestoppt.',
    'Die Arbeit an einem Ticket, das in ein anderes Projekt verschoben wurde, ist abgeschlossen, der Pull Request '
      + 'wurde gemergt.',
  ])
  assert.equal(text('de', 'merged', 'untitled', PR),
    `Ein Ticket ohne Titel steht nach dem Merge des [Pull Requests](${PR}) in der Spalte „Erledigt“.`)
})

test('no language but English splices in an English ticket name', () => {
  const events: TicketWorkNewsEvent[] = ['question', 'stuck', 'finished', 'cancelled', 'merged']
  for (const language of ['cs', 'de', 'es', 'fr', 'it'] as const) {
    for (const event of events) {
      for (const ticket of ['named', 'untitled', 'moved'] as const) {
        const line = text(language, event, ticket, PR)
        assert.ok(!line.includes(MOVED_TICKET_PHRASE) && !line.includes('untitled ticket'), `${language} ${event} ${ticket}`)
        assert.notEqual(line, text('en-GB', event, ticket, PR), `${language} ${event} ${ticket}`)
      }
    }
  }
})
