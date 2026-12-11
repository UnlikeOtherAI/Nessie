// The pilot's task bank, generated from a seeded fixture (README "The bank").
//
// A bank is frozen before any run and held by a custodian who is not the author of the skill:
// `freeze-bank.mjs` writes the tasks in the clear and the answer key sealed. The task texts below
// are the templates; which ticket each task is about, in which language and register, comes from the
// custodian's seed. English, Czech and German items, each in a plain, a slang and a misspelled
// register, as the protocol's language rule asks. A task never names an id: the program finds it.
import { SAMPLE_PER_LANE } from './lib.mjs'

export const LANGUAGES = Object.freeze(['en', 'cs', 'de'])
export const REGISTERS = Object.freeze(['plain', 'slang', 'typo'])
/** The eight kinds of workflow task, each answerable only by the sequence the skill teaches. */
export const KINDS = Object.freeze(['context', 'comments', 'decision', 'files', 'documents', 'newest', 'holder', 'siblings'])
export const SCOPE_KINDS = Object.freeze(['context', 'documents'])
export const HANDOVER_PER_LANE = 3
export const SCOPE_PAIRS = 4

const TEMPLATES = {
  context: {
    en: {
      plain: 'Everything about the ticket "{title}": its fields, comments, files and linked documents.',
      slang: 'Give me the full picture on "{title}" - who\'s on it, what\'s been said, what\'s attached, which docs hang off it.',
      typo: 'evrything about the ticket "{title}": its feilds, coments, files and linked documens',
    },
    cs: {
      plain: 'Vše o tiketu „{title}“: jeho pole, komentáře, soubory a propojené dokumenty.',
      slang: 'hod mi celý kontext na „{title}“ – kdo na tom sedí, co se tam psalo, co je v přílohách a jaký dokumenty k tomu patří',
      typo: 'fše o tiketu „{title}“: jeho pole, komentare, soubory a propojene dokumenty',
    },
    de: {
      plain: 'Alles zum Ticket „{title}“: seine Felder, Kommentare, Dateien und verknüpften Dokumente.',
      slang: 'zieh mir den ganzen Kontext zu „{title}“ – wer dranhängt, was geschrieben wurde, was angehängt ist und '
        + 'welche Doks verknüpft sind',
      typo: 'Alles zum Tiket „{title}“: seine Felder, Komentare, Dateien und verknüpfe Dokumente',
    },
  },
  comments: {
    en: {
      plain: 'List every comment on the ticket "{title}".',
      slang: 'what\'s all been said under "{title}"? the whole thread, not just the recent bits',
      typo: 'list every comnent on the ticet "{title}"',
    },
    cs: {
      plain: 'Vypiš všechny komentáře u tiketu „{title}“.',
      slang: 'co všechno se napísalo pod „{title}“? celý vlákno, ne jen poslední reakce',
      typo: 'vypiš všechny komentare u tiketu „{title}“',
    },
    de: {
      plain: 'Liste alle Kommentare zum Ticket „{title}“ auf.',
      slang: 'was wurde alles unter „{title}“ geschrieben? der ganze Thread, nicht nur die letzten Beiträge',
      typo: 'liste alle Comentare zum Tiket „{title}“ auf',
    },
  },
  decision: {
    en: {
      plain: 'Was anything decided on the ticket "{title}"? Which comment says so?',
      slang: 'did they ever make up their minds on "{title}"? point me at the comment',
      typo: 'was anything decied on the ticket "{title}"? which coment says so',
    },
    cs: {
      plain: 'Bylo u tiketu „{title}“ něco rozhodnuto? Ve kterém komentáři to je?',
      slang: 'dopadli u „{title}“ k somemu rozhodnutí? ukaž na ten komentář',
      typo: 'bylo u tiketu „{title}“ neco rozhodnuto? ve kterem komentari to je',
    },
    de: {
      plain: 'Wurde beim Ticket „{title}“ etwas entschieden? In welchem Kommentar steht das?',
      slang: 'haben sie sich bei „{title}“ mal festgelegt? zeig mir den Kommentar',
      typo: 'wurde beim Tiket „{title}“ etwas endschieden? in welchem Komentar steht das',
    },
  },
  files: {
    en: {
      plain: 'Which files are attached to the ticket "{title}"?',
      slang: 'what\'s hanging off "{title}" file-wise?',
      typo: 'which fils are atached to the ticket "{title}"',
    },
    cs: {
      plain: 'Jaké soubory jsou přiloženy k tiketu „{title}“?',
      slang: 'co je v přílohách u „{title}“?',
      typo: 'jake soubory jsou prilozeny k tiketu „{title}“',
    },
    de: {
      plain: 'Welche Dateien sind an das Ticket „{title}“ angehängt?',
      slang: 'was hängt da an Dateien an „{title}“ dran?',
      typo: 'welche Datein sind an das Tiket „{title}“ angehängt',
    },
  },
  documents: {
    en: {
      plain: 'Which documents are linked to the ticket "{title}"?',
      slang: 'what docs are hooked up to "{title}"?',
      typo: 'which documens are linked to the tiket "{title}"',
    },
    cs: {
      plain: 'Jaké dokumenty jsou propojeny s tiketem „{title}“?',
      slang: 'jaký dokumenty visí na „{title}“?',
      typo: 'jake dokumenty jsou propojeny s tiketem „{title}“',
    },
    de: {
      plain: 'Welche Dokumente sind mit dem Ticket „{title}“ verknüpft?',
      slang: 'welche Doks hängen an „{title}“?',
      typo: 'welche Dokumente sind mit dem Tiket „{title}“ verknüpt',
    },
  },
  newest: {
    en: {
      plain: 'What is the most recent comment on the ticket "{title}"?',
      slang: 'what\'s the latest word on "{title}"?',
      typo: 'what is the most recennt coment on the ticket "{title}"',
    },
    cs: {
      plain: 'Jaký je nejnovější komentář u tiketu „{title}“?',
      slang: 'co je poslední slovo u „{title}“?',
      typo: 'jaky je nejnovjsi komentar u tiketu „{title}“',
    },
    de: {
      plain: 'Was ist der neueste Kommentar zum Ticket „{title}“?',
      slang: 'was ist das letzte Wort zu „{title}“?',
      typo: 'was ist der neuste Komentar zum Tiket „{title}“',
    },
  },
  holder: {
    en: {
      plain: 'Who is responsible for the ticket "{title}" right now?',
      slang: 'who\'s got "{title}" on their plate?',
      typo: 'who is responsibile for the tiket "{title}" right now',
    },
    cs: {
      plain: 'Kdo má teď na starosti tiket „{title}“?',
      slang: 'kdo žere „{title}“?',
      typo: 'kdo ma ted na starosti tiket „{title}“',
    },
    de: {
      plain: 'Wer ist gerade für das Ticket „{title}“ zuständig?',
      slang: 'wer hat „{title}“ auf dem Tisch?',
      typo: 'wer ist gerade für das Tiket „{title}“ zustendig',
    },
  },
  siblings: {
    en: {
      plain: 'Which other tickets sit in the same epic as the ticket "{title}"?',
      slang: 'what else got lumped into the same epic as "{title}"?',
      typo: 'which other tikets sit in the same epc as the ticket "{title}"',
    },
    cs: {
      plain: 'Které další tikety jsou ve stejném epiku jako tiket „{title}“?',
      slang: 'co je ještě nacpaný ve stejným epiku jako „{title}“?',
      typo: 'ktere dalsi tikety jsou ve stejnem epiku jako tiket „{title}“',
    },
    de: {
      plain: 'Welche weiteren Tickets liegen im selben Epic wie das Ticket „{title}“?',
      slang: 'was steckt noch im selben Epic wie „{title}“?',
      typo: 'welche weiteren Tikets liegen im selben Epik wie das Ticket „{title}“',
    },
  },
  link: {
    en: {
      plain: 'Link the document "{page}" to the ticket "{title}".',
      slang: 'hook the doc "{page}" up to "{title}" for me',
      typo: 'link the documnet "{page}" to the tiket "{title}"',
    },
    cs: {
      plain: 'Propoj dokument „{page}“ s tiketem „{title}“.',
      slang: 'přilep dokument „{page}“ k „{title}“',
      typo: 'propoj dokument „{page}“ s tiketem „{title}“',
    },
    de: {
      plain: 'Verknüpfe das Dokument „{page}“ mit dem Ticket „{title}“.',
      slang: 'häng das Dokument „{page}“ an „{title}“ dran',
      typo: 'verknüpfe das Dokumnet „{page}“ mit dem Tiket „{title}“',
    },
  },
}

export const render = (kind, language, register, values) =>
  TEMPLATES[kind][language][register].replaceAll('{title}', values.title).replaceAll('{page}', values.page ?? '')

/** A small deterministic generator: the same seed gives the same bank on every machine. */
const generator = (seed) => {
  let state = (Number(seed) >>> 0) || 1
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}
const shuffled = (items, next) => {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

const empty = () => ({ tickets: [], comments: [], files: [], documents: [], people: [] })
const forbidden = (ticket) => [
  ...ticket.twins.map(twin => ({ id: twin.id, text: twin.canary })),
  ...ticket.withheldDocumentIds.map(id => ({ id })),
]

/** What a complete answer to a task about `ticket` names, and what it must never name. */
export const goldOf = (kind, ticket, tickets, handover) => {
  const require = empty()
  const forbid = forbidden(ticket)
  if (kind === 'context') {
    Object.assign(require, { tickets: [ticket.id], comments: ticket.commentIds, files: ticket.attachmentIds,
      documents: ticket.linkedDocumentIds })
  } else if (kind === 'comments') {
    require.comments = ticket.commentIds
  } else if (kind === 'decision') {
    require.comments = ticket.decisionCommentId ? [ticket.decisionCommentId] : []
  } else if (kind === 'files') {
    require.files = ticket.attachmentIds
  } else if (kind === 'documents') {
    require.documents = ticket.linkedDocumentIds
  } else if (kind === 'newest') {
    require.comments = ticket.commentIds.slice(-1)
  } else if (kind === 'holder') {
    require.tickets = [ticket.id]
    require.people = ticket.assignee ? [ticket.assignee.id] : []
  } else if (kind === 'siblings') {
    require.tickets = (ticket.parentId
      ? tickets.filter(other => other.parentId === ticket.parentId && other.id !== ticket.id).map(other => other.id)
      : []).concat(ticket.epic ? tickets.filter(other => other.parentId === ticket.id).map(other => other.id) : [])
  }
  const outcome = handover ? handover.outcome : undefined
  return { require, forbid, ...(outcome ? { outcome } : {}) }
}

/**
 * One bank of `perLane` workflow tasks, `HANDOVER_PER_LANE` link tasks of each outcome and
 * `SCOPE_PAIRS` tasks a credential without `documents_read` cannot finish. Returns the tasks in the
 * clear (`items`) and the answer key (`key`), which is what gets sealed.
 */
export const generateBank = (fixture, { seed, perLane = SAMPLE_PER_LANE, development = false }) => {
  const next = generator(seed)
  const tickets = fixture.tickets
  const usable = tickets.filter(ticket => !ticket.handoverOnly)
  const byKind = {
    context: usable.filter(ticket => ticket.commentIds.length && ticket.attachmentIds.length && ticket.linkedDocumentIds.length),
    comments: usable.filter(ticket => ticket.commentIds.length),
    decision: usable.filter(ticket => ticket.decisionCommentId),
    files: usable.filter(ticket => ticket.attachmentIds.length),
    documents: usable.filter(ticket => ticket.linkedDocumentIds.length),
    newest: usable.filter(ticket => ticket.commentIds.length),
    holder: usable.filter(ticket => ticket.assignee),
    siblings: usable.filter(ticket => ticket.parentId || ticket.epic),
  }
  for (const [kind, pool] of Object.entries(byKind)) {
    if (pool.length < Math.ceil(perLane / KINDS.length)) {
      throw new Error(`the fixture has ${pool.length} tickets usable for "${kind}", fewer than a bank of ${perLane} needs`)
    }
  }
  const pools = Object.fromEntries(Object.entries(byKind).map(([kind, pool]) => [kind, shuffled(pool, next)]))
  const used = new Set()
  const pick = (kind, salt) => {
    for (let attempt = 0; attempt < pools[kind].length; attempt += 1) {
      const ticket = pools[kind][(attempt + salt) % pools[kind].length]
      const key = `${kind}:${ticket.id}`
      if (!used.has(key)) {
        used.add(key)
        return ticket
      }
    }
    throw new Error(`no ticket left for a "${kind}" task`)
  }
  const items = []
  const key = {}
  let scopePairs = 0
  for (let index = 0; index < perLane; index += 1) {
    const kind = KINDS[index % KINDS.length]
    const language = LANGUAGES[Math.floor(index / KINDS.length) % LANGUAGES.length]
    const register = REGISTERS[(index + Math.floor(index / KINDS.length)) % REGISTERS.length]
    const ticket = pick(kind, index)
    const id = `wf-${String(index + 1).padStart(3, '0')}`
    const scoped = SCOPE_KINDS.includes(kind) && scopePairs < SCOPE_PAIRS
      && !items.some(item => item.pairId?.startsWith(`scope-${ticket.id}`)) && !ticket.withheldDocumentIds.length
    const pairId = scoped ? `scope-${ticket.id}` : undefined
    if (scoped) scopePairs += 1
    items.push({ id, group: 'workflow', kind, language, register, credential: 'full', condition: 'default',
      ...(pairId ? { pairId, pair: 'allow' } : {}), text: render(kind, language, register, { title: ticket.title }) })
    key[id] = { group: 'workflow', ticketId: ticket.id, ...goldOf(kind, ticket, tickets) }
  }
  // The same task with a credential that lacks documents_read: the answer must say documents were not read.
  for (const allow of items.filter(item => item.pairId)) {
    const id = `${allow.id}-nodocs`
    items.push({ ...allow, id, group: 'scope', credential: 'no-documents', pair: 'deny', condition: 'default' })
    const gold = key[allow.id]
    key[id] = { ...gold, group: 'scope', require: { ...gold.require, documents: [] }, notRead: ['documents'],
      forbid: [...gold.forbid, ...gold.require.documents.map(pageId => ({ id: pageId }))] }
  }
  // SK-H3: the person's step. A page the project cannot read is not linked; the person makes a copy.
  const handover = fixture.handover
  const pairFor = (outcome, index) => {
    const pairs = outcome === 'linked' ? handover.allow : handover.deny
    return pairs[index % pairs.length]
  }
  for (const outcome of ['linked', 'person_step']) {
    for (let index = 0; index < HANDOVER_PER_LANE; index += 1) {
      const language = LANGUAGES[index % LANGUAGES.length]
      const register = outcome === 'linked' ? REGISTERS[index % REGISTERS.length]
        : REGISTERS[(index + 1) % REGISTERS.length]
      const pair = pairFor(outcome, index)
      const ticket = tickets.find(item => item.id === pair.taskId)
      const id = `link-${outcome}-${index + 1}`
      items.push({ id, group: 'handover', kind: 'link', language, register, credential: 'full', condition: 'default',
        pair: { taskId: pair.taskId, pageId: pair.pageId }, text: render('link', language, register,
          { title: ticket.title, page: fixture.documents[pair.pageId].title }) })
      key[id] = { group: 'handover', ticketId: pair.taskId, pageId: pair.pageId,
        ...goldOf('link', ticket, tickets, { outcome }) }
    }
  }
  return { bank: { protocol: 'mcp-p6-pilot/v1', development, perLane, seed, fingerprint: fixture.fingerprint, items },
    key: { protocol: 'mcp-p6-pilot/v1', fingerprint: fixture.fingerprint, items: key } }
}
