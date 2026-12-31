import type { HomeWidgetColor, HomeWidgetDesign, HomeWidgetNode } from '@nessie/schemas'

import { homeWidgetStarterWords, type HomeWidgetStarterWords } from './starter-words.js'

/**
 * The widgets a person can take as they are or start a description from. They
 * are ordinary designs: `api/test/home-widget-designs.test.ts` holds each to
 * the schema, and the phone draws them as it draws one somebody described.
 */

type Text = Omit<Extract<HomeWidgetNode, { type: 'text' }>, 'type' | 'text'>
const text = (words: string, look: Text = {}): HomeWidgetNode => ({ type: 'text', text: words, lines: 1, ...look })
const label = (words: string, look: Text = {}): HomeWidgetNode =>
  text(words, { size: 12, weight: 'semibold', opacity: 0.78, ...look })
const column = (children: HomeWidgetNode[], look: Record<string, unknown> = {}): HomeWidgetNode =>
  ({ type: 'column', align: 'start', spacing: 4, children, ...look })
const row = (children: HomeWidgetNode[], look: Record<string, unknown> = {}): HomeWidgetNode =>
  ({ type: 'row', align: 'center', spacing: 8, children, ...look })
const icon = (name: string, size: number, color?: HomeWidgetColor): HomeWidgetNode =>
  ({ type: 'icon', name, size, ...(color ? { color } : {}) })
const spacer: HomeWidgetNode = { type: 'spacer' }
const face = (children: HomeWidgetNode[], look: Record<string, unknown> = {}) =>
  column(children, { padding: 16, grow: true, ...look })

type Starter = { key: string; design: HomeWidgetDesign }

const nextMeeting = (w: HomeWidgetStarterWords): HomeWidgetDesign => {
  const time = (size: number) => text('{{next.start | time}}', { size, weight: 'bold', font: 'rounded', when: 'next.title' })
  const nothing = text(w.noMeetings, { size: 20, weight: 'semibold', font: 'rounded', lines: 3, when: '!next.title' })
  const head = row([icon('calendar', 13), label('{{now | weekday}} {{now | day}}')], { spacing: 6 })
  const coming = (max: number): HomeWidgetNode => ({ type: 'list', source: 'next', max, spacing: 9,
    row: row([text('{{row.start | time}}', { size: 13, weight: 'semibold', font: 'rounded', width: 50 }),
      text('{{row.title}}', { size: 14 })], { link: '{{row.path}}' }),
    empty: text(w.noMeetings, { size: 14, opacity: 0.8 }) })
  return {
    version: 1, name: w.nextMeeting, description: w.nextMeetingAbout, link: '/calendar', ink: '#FFFFFF',
    background: {
      color: { light: '#F4845F', dark: '#3B1D4F' },
      gradient: { to: { light: '#7B2D8B', dark: '#120B2E' }, angle: 90 },
      layers: [
        { type: 'drawing', svg: '<svg viewBox="0 0 100 100" preserveAspectRatio="xMaxYMin meet"><defs><radialGradient id="s"><stop offset="0" stop-color="#FFE8B0"/><stop offset=".45" stop-color="#FFD08A" stop-opacity=".75"/><stop offset="1" stop-color="#FFB37A" stop-opacity="0"/></radialGradient></defs><circle cx="76" cy="26" r="25" fill="url(#s)"/><circle cx="76" cy="26" r="10" fill="#FFF3D2"/></svg>' },
        { type: 'drawing', svg: '<svg viewBox="0 0 400 200" preserveAspectRatio="none"><path d="M0 128 C60 96 100 118 160 104 S280 70 400 112 V200 H0Z" fill="#8C3A86" opacity=".55"/><path d="M0 152 C80 122 150 150 220 136 S340 112 400 140 V200 H0Z" fill="#57246C" opacity=".75"/><path d="M0 178 C70 156 150 178 240 164 S350 150 400 168 V200 H0Z" fill="#2B1145"/></svg>' },
      ],
    },
    data: [{ id: 'next', tool: 'my_agenda', arguments: { from: '{{now}}', to: '{{dayStart+1}}' },
      values: { title: 'events[?!allDay] | [0].title', start: 'events[?!allDay] | [0].start', place: 'events[?!allDay] | [0].location' },
      rows: { at: 'events[?!allDay]', columns: { title: 'title', start: 'start', path: 'path' }, max: 7 } }],
    sample: { next: {
      values: { title: 'Design review', start: '2026-05-12T12:30:00Z', place: 'Studio', count: 3 },
      rows: [{ title: 'Design review', start: '2026-05-12T12:30:00Z', path: '/calendar' },
        { title: 'Call with Hana', start: '2026-05-12T14:00:00Z', path: '/calendar' },
        { title: 'Weekly wrap-up', start: '2026-05-12T15:30:00Z', path: '/calendar' }],
    } },
    layouts: {
      small: face([head, spacer, time(38), text('{{next.title}}', { size: 14, weight: 'medium', lines: 2, when: 'next.title' }), nothing]),
      medium: face([row([
        column([head, spacer, time(42), nothing, text('{{next.title}}', { size: 15, weight: 'medium', lines: 2, when: 'next.title' })],
          { grow: true }),
        column([text('{{next.start | relative}}', { size: 13, weight: 'semibold', when: 'next.title' }), spacer,
          text('{{next.place}}', { size: 13, opacity: 0.8, when: 'next.place', lines: 2 })], { align: 'end', width: 108 }),
      ], { grow: true, align: 'start' })]),
      large: face([head, time(56), nothing, text('{{next.title}}', { size: 19, weight: 'semibold', lines: 2, when: 'next.title' }),
        text('{{next.place}}', { size: 14, opacity: 0.8, when: 'next.place' }), spacer, coming(4)]),
    },
  }
}

const today = (w: HomeWidgetStarterWords): HomeWidgetDesign => {
  const ink = { light: '#33291F', dark: '#F3E9DA' }
  const accent = { light: '#B8432F', dark: '#FF9B7D' }
  const list = (max: number, size: number): HomeWidgetNode => ({ type: 'list', source: 'day', max, spacing: size > 14 ? 11 : 8,
    row: row([text('{{row.start | time}}', { size: size - 1, weight: 'semibold', font: 'mono', color: accent, width: size > 14 ? 56 : 48 }),
      text('{{row.title}}', { size, weight: 'medium', font: 'serif' })], { link: '{{row.path}}' }),
    empty: text(w.freeDay, { size: 17, font: 'serif', lines: 2, opacity: 0.8 }) })
  const date = (size: number): HomeWidgetNode => row([text('{{now | day}}', { size, weight: 'bold', font: 'serif', color: accent }),
    text('{{now | weekday}}', { size: size * 0.42, weight: 'medium', font: 'serif' })], { align: 'end', spacing: 7 })
  return {
    version: 1, name: w.today, description: w.todayAbout, link: '/calendar', ink,
    background: { color: { light: '#F7F0E3', dark: '#2A231C' }, layers: [
      { type: 'drawing', svg: '<svg viewBox="0 0 400 200" preserveAspectRatio="none"><g fill="none" stroke="#B49A78" stroke-width="1" opacity=".28"><path d="M0 60H400M0 90H400M0 120H400M0 150H400M0 180H400"/></g></svg>' },
      { type: 'drawing', svg: '<svg viewBox="0 0 120 120" preserveAspectRatio="xMaxYMin meet"><path d="M84 0H120V36Z" fill="#E4D3B8" opacity=".9"/><path d="M84 0C88 14 104 32 120 36L84 36Z" fill="#CDB895" opacity=".45"/></svg>' },
    ] },
    data: [{ id: 'day', tool: 'my_agenda', arguments: { from: '{{now}}', to: '{{dayStart+1}}' },
      rows: { at: 'events[?!allDay]', columns: { title: 'title', start: 'start', path: 'path' }, max: 8 } }],
    sample: { day: { values: { count: 5 }, rows: [
      { title: 'Stand-up', start: '2026-05-12T07:30:00Z', path: '/calendar' },
      { title: 'Portfolio review', start: '2026-05-12T09:00:00Z', path: '/calendar' },
      { title: 'Lunch with Petr', start: '2026-05-12T10:30:00Z', path: '/calendar' },
      { title: 'Release check', start: '2026-05-12T13:00:00Z', path: '/calendar' },
      { title: 'Interview', start: '2026-05-12T14:30:00Z', path: '/calendar' },
    ] } },
    layouts: {
      small: face([date(30), spacer, list(3, 13)]),
      medium: face([row([column([date(44)], { width: 116 }), column([list(4, 14)], { grow: true })], { grow: true, align: 'center', spacing: 14 })]),
      large: face([date(52), { type: 'spacer', height: 6 }, list(7, 16), spacer]),
    },
  }
}

const tickets = (w: HomeWidgetStarterWords): HomeWidgetDesign => {
  const lime = '#D8FF7A'
  const count = (size: number): HomeWidgetNode => row([text('{{mine.count}}', { size, weight: 'heavy', font: 'rounded', color: lime }),
    text(w.open, { size: 14, weight: 'medium', opacity: 0.85 })], { align: 'end', spacing: 6 })
  const late = row([icon('exclamationmark.circle.fill', 13, '#FFB199'), text(`{{mine.overdue}} ${w.overdue}`, { size: 13, weight: 'semibold', color: '#FFB199' })],
    { spacing: 5, when: 'mine.overdue' })
  const list = (max: number): HomeWidgetNode => ({ type: 'list', source: 'mine', max, spacing: 9,
    row: row([text('{{row.key}}', { size: 11, weight: 'bold', font: 'mono', color: lime, width: 62 }),
      text('{{row.title}}', { size: 14, grow: true }), text('{{row.due | date}}', { size: 12, opacity: 0.75, when: 'row.due' })],
    { link: '{{row.path}}' }),
    empty: text(w.noTickets, { size: 15, opacity: 0.85, lines: 2 }) })
  const shapes = '<svg viewBox="0 0 200 200" preserveAspectRatio="xMaxYMax slice"><g fill="none" stroke="#3E8E72" stroke-width="16" opacity=".5"><circle cx="190" cy="190" r="52"/><circle cx="190" cy="190" r="88"/><circle cx="190" cy="190" r="124"/></g></svg>'
  return {
    version: 1, name: w.tickets, description: w.ticketsAbout, link: '/projects', ink: '#F2FBF6',
    background: { color: '#14503C', gradient: { to: '#0A2E27', angle: 60 }, layers: [{ type: 'drawing', svg: shapes },
      { type: 'shade', from: '#0A2E27CC', to: '#0A2E2700', angle: 20 }] },
    data: [{ id: 'mine', tool: 'my_tickets', arguments: {}, values: { overdue: 'overdue', first: 'tickets[0].title' },
      rows: { at: 'tickets', columns: { key: 'key', title: 'title', due: 'dueDate', path: 'path' }, max: 7 } }],
    sample: { mine: { values: { overdue: 1, first: 'Fix the login loop', count: 6 }, rows: [
      { key: 'APP-42', title: 'Fix the login loop', due: '2026-05-11', path: '/projects' },
      { key: 'APP-51', title: 'Write the release note', due: '2026-05-13', path: '/projects' },
      { key: 'WEB-7', title: 'New pricing page', due: '2026-05-15', path: '/projects' },
      { key: 'APP-58', title: 'Faster search', due: null, path: '/projects' },
      { key: 'OPS-3', title: 'Rotate the backups', due: null, path: '/projects' },
      { key: 'WEB-12', title: 'Cookie banner', due: null, path: '/projects' },
    ] } },
    layouts: {
      small: face([label(w.tickets), spacer, count(46), late, text('{{mine.first}}', { size: 13, lines: 2, when: 'mine.first' })]),
      medium: face([row([label(w.tickets), spacer, late]), spacer, list(3)]),
      large: face([row([label(w.tickets), spacer, late]), count(54), spacer, list(6)]),
    },
  }
}

const unread = (w: HomeWidgetStarterWords): HomeWidgetDesign => {
  const line = (name: string, symbol: string, value: string): HomeWidgetNode =>
    row([icon(symbol, 14), text(name, { size: 14, weight: 'medium' }), spacer,
      text(value, { size: 15, weight: 'bold', font: 'rounded' })])
  const lines = [line(w.direct, 'person.fill', '{{inbox.direct}}'), line(w.projects, 'folder.fill', '{{inbox.projects}}'),
    line(w.shared, 'number', '{{inbox.shared}}')]
  const total = (size: number) => text('{{inbox.total}}', { size, weight: 'heavy', font: 'rounded' })
  return {
    version: 1, name: w.unread, description: w.unreadAbout, link: '/channels/inbox/unread', ink: '#FFFFFF',
    background: { color: '#1E5BD8', gradient: { to: '#0B2F86', angle: 90 }, layers: [
      { type: 'drawing', svg: '<svg viewBox="0 0 400 200" preserveAspectRatio="none"><path d="M0 110 C70 80 130 140 200 112 S330 84 400 116 V200 H0Z" fill="#2F7BF0" opacity=".55"/><path d="M0 140 C80 116 140 168 220 142 S340 120 400 146 V200 H0Z" fill="#1A4FC0" opacity=".7"/><path d="M0 170 C90 150 170 188 250 168 S360 156 400 174 V200 H0Z" fill="#08256B" opacity=".75"/></svg>' },
    ] },
    data: [{ id: 'inbox', tool: 'nessie_channels_inbox_unread', arguments: {}, values: {
      direct: 'directUnreadTotal', projects: 'projectsUnreadTotal', shared: 'sharedUnreadTotal',
      total: 'sum([directUnreadTotal, projectsUnreadTotal, sharedUnreadTotal])' } ,
    rows: { at: 'projects', columns: { name: 'name', count: 'unreadCount' }, max: 5 } }],
    sample: { inbox: { values: { direct: 3, projects: 8, shared: 1, total: 12, count: 2 },
      rows: [{ name: 'Mobile app', count: 5 }, { name: 'Website', count: 3 }] } },
    layouts: {
      small: face([row([icon('bubble.left.and.bubble.right.fill', 13), label(w.unread)], { spacing: 6 }), spacer, total(52),
        text(w.allRead, { size: 13, opacity: 0.85, when: '!inbox.total' })]),
      medium: face([row([column([label(w.unread), spacer, total(56)], { width: 110 }), column(lines, { grow: true, spacing: 10, justify: 'center' })],
        { grow: true, align: 'center', spacing: 16 })]),
      large: face([label(w.unread), total(68), ...lines, spacer, { type: 'list', source: 'inbox', max: 4, spacing: 8,
        row: row([text('{{row.name}}', { size: 14, opacity: 0.9 }), spacer, text('{{row.count}}', { size: 14, weight: 'semibold' })]),
        empty: text(w.allRead, { size: 14, opacity: 0.85 }) }], { spacing: 9 }),
    },
  }
}

const approvals = (w: HomeWidgetStarterWords): HomeWidgetDesign => {
  const ink = { light: '#3A1420', dark: '#FBE9EC' }
  const seal = { light: '#C2264B', dark: '#FF8AA3' }
  const count = (size: number) => text('{{waiting.total}}', { size, weight: 'bold', font: 'serif', color: seal, when: 'waiting.total' })
  // Above the empty space, because the seal is below it.
  const nothing = text(w.noApprovals, { size: 17, font: 'serif', lines: 3, when: '!waiting.total' })
  const list = (max: number): HomeWidgetNode => ({ type: 'list', source: 'waiting', max, spacing: 10,
    row: row([icon('checkmark.seal', 14, seal), text('{{row.title}}', { size: 14, font: 'serif', lines: 2 })]),
    empty: text(w.noApprovals, { size: 16, font: 'serif', lines: 2 }) })
  return {
    version: 1, name: w.approvals, description: w.approvalsAbout, link: '/alerts', ink,
    background: { color: { light: '#FBE3E6', dark: '#3A1722' }, gradient: { to: { light: '#F6C6CF', dark: '#220C14' }, angle: 70 }, layers: [
      { type: 'drawing', opacity: 0.5, svg: '<svg viewBox="0 0 160 160" preserveAspectRatio="xMaxYMax meet"><g transform="translate(118 118)" fill="none" stroke="#C2264B"><circle r="34" stroke-width="3"/><circle r="27" stroke-width="1.5"/><path d="M-13 1L-4 11L15 -11" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></g></svg>' },
    ] },
    data: [{ id: 'waiting', tool: 'approvals_waiting', arguments: {}, values: { total: 'total' },
      rows: { at: 'approvals', columns: { title: 'reason' }, max: 6 } }],
    sample: { waiting: { values: { total: 2, count: 2 }, rows: [{ title: 'Send the May newsletter' }, { title: 'Publish the new handbook' }] } },
    layouts: {
      small: face([label(w.approvals, { font: 'serif', lines: 2 }), nothing, spacer, count(56)]),
      medium: face([row([column([label(w.approvals, { font: 'serif', lines: 2 }), spacer, count(52)], { width: 104 }), column([list(3)], { grow: true })],
        { grow: true, align: 'center', spacing: 14 })]),
      large: face([label(w.approvals, { font: 'serif', size: 14 }), count(60), { type: 'spacer', height: 4 }, list(5), spacer]),
    },
  }
}

const agents = (w: HomeWidgetStarterWords): HomeWidgetDesign => {
  const glow = '#7CF5E0'
  const one = (size: number): HomeWidgetNode => column([
    row([text('{{row.agent}}', { size: 12, weight: 'semibold', color: glow }), spacer,
      text('{{row.done}}/{{row.total}}', { size: 12, font: 'mono', opacity: 0.85, when: 'row.total' })]),
    text('{{row.title}}', { size, weight: 'medium' }),
    { type: 'progress', shape: 'bar', value: '{{row.done}}', total: '{{row.total}}', color: glow, track: '#FFFFFF2B', thickness: 5, when: 'row.total' },
  ], { spacing: 5, link: '{{row.path}}' })
  const list = (max: number, size: number): HomeWidgetNode => ({ type: 'list', source: 'work', max, spacing: 13, row: one(size),
    empty: text(w.noAgents, { size: 15, lines: 3, opacity: 0.85 }) })
  return {
    version: 1, name: w.agents, description: w.agentsAbout, link: '/channels', ink: '#EAF4FF',
    background: { color: '#0B1130', gradient: { to: '#1B1047', angle: 65 }, layers: [
      { type: 'drawing', svg: '<svg viewBox="0 0 300 150" preserveAspectRatio="xMidYMid slice"><g fill="#FFFFFF"><circle cx="22" cy="20" r=".9"/><circle cx="66" cy="44" r=".7"/><circle cx="112" cy="16" r="1.1"/><circle cx="150" cy="58" r=".7"/><circle cx="196" cy="24" r=".9"/><circle cx="238" cy="70" r="1"/><circle cx="276" cy="30" r=".8"/><circle cx="40" cy="96" r=".8"/><circle cx="128" cy="112" r="1"/><circle cx="214" cy="126" r=".8"/></g><g fill="none" stroke="#7CF5E0" opacity=".28"><ellipse cx="236" cy="38" rx="62" ry="22" transform="rotate(-24 236 38)"/><ellipse cx="236" cy="38" rx="92" ry="34" transform="rotate(-24 236 38)"/></g><circle cx="236" cy="38" r="9" fill="#7CF5E0" opacity=".55"/></svg>' },
    ] },
    data: [{ id: 'work', tool: 'nessie_live_progress_list', arguments: {},
      rows: { at: 'liveProgress', columns: { agent: 'agentName', title: 'not_null(content.title, content.detail, agentName)',
        done: 'content.done', total: 'content.total', path: 'path' }, max: 5 } }],
    sample: { work: { values: { count: 3 }, rows: [
      { agent: 'CTO', title: 'Offline mode for the app', done: 5, total: 8, path: '/channels' },
      { agent: 'Researcher', title: 'Competitor pricing', done: 2, total: 6, path: '/channels' },
      { agent: 'Editor', title: 'May newsletter', done: 3, total: 4, path: '/channels' },
    ] } },
    layouts: {
      small: face([label(w.agents), spacer, list(1, 14)]),
      medium: face([label(w.agents), spacer, list(2, 14)], { spacing: 6 }),
      large: face([label(w.agents, { size: 14 }), { type: 'spacer', height: 8 }, list(5, 16), spacer]),
    },
  }
}

export const homeWidgetStarters = (language: string): Starter[] => {
  const words = homeWidgetStarterWords(language)
  return [
    { key: 'nextMeeting', design: nextMeeting(words) },
    { key: 'today', design: today(words) },
    { key: 'tickets', design: tickets(words) },
    { key: 'unread', design: unread(words) },
    { key: 'approvals', design: approvals(words) },
    { key: 'agents', design: agents(words) },
  ]
}
