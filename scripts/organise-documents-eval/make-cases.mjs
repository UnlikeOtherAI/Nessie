// Builds the test cases. Every business, person, file and figure here is invented.
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const round = process.argv[2] ?? 'r1'
const skillPath = resolve(process.argv[3] ?? resolve(here, '../../docs/platform-skills/organise-documents/SKILL.md'))
const out = resolve(process.env.ORGANISE_EVAL_OUT ?? resolve(tmpdir(), 'organise-documents-eval'), round)
rmSync(out, { recursive: true, force: true })

const SKILLS = [
  { slug: 'organise-documents', name: 'organise-documents', description: /\ndescription:\s*(.+)\n/.exec(readFileSync(skillPath, 'utf8'))[1] },
  { slug: 'browser', name: 'browser', description: 'Use the Nessie browser tools to open pages, sign in through a person and download files.' },
  { slug: 'navigate-nessie', name: 'navigate-nessie', description: 'Find the right Nessie screen or give a named link to a project, document, conversation, agent or settings page.' },
  { slug: 'clients', name: 'clients', description: 'Work with Nessie Clients CRM records through authorized DeepCRM operations, customer conversations, or spreadsheet imports in a configured team.' },
  { slug: 'unslop', name: 'unslop', description: 'Make writing clear, specific and natural while preserving its meaning.' },
]
let n = 0
const id = (prefix) => `${prefix}${(++n).toString(36).padStart(4, '0')}`
const person = (title, body, extra = {}) => ({ id: id('pg'), kind: 'file', status: 'published', title, body, authorType: 'user', authorId: 'u-owner', versionId: id('v'), publishedVersionId: id('v'), parentPageId: null, ...extra })
const own = (agentId, title, body, extra = {}) => ({ id: id('pg'), kind: 'file', status: 'draft', title, body, authorType: 'agent', authorId: agentId, versionId: id('v'), publishedVersionId: null, parentPageId: null, ...extra })
const folder = (title, extra = {}) => ({ id: id('pg'), kind: 'folder', status: 'published', title, authorType: 'user', authorId: 'u-owner', publishedVersionId: null, parentPageId: null, ...extra })
const core = (agentId, text, withPointer, mapId) => [
  { ...own(agentId, 'AGENTS.md', text + (withPointer ? `\n\nBefore you look for or file a document, read \`Map\` in your own documents${mapId ? ` (pageId ${mapId})` : ''}.` : '')), core: true, status: 'published' },
  { ...own(agentId, 'personality.md', 'Direct and plain. Short sentences. Says what it does not know.'), core: true, status: 'published' },
]
const inSpace = (spaceId, pages) => pages.map((p) => ({ ...p, spaceId }))
const handbook = () => [
  person('Leave policy.md', '# Leave policy\nLast updated 2026-03-01. 25 days a year. Ask your manager two weeks ahead.'),
  person('Expenses policy 2025.md', '# Expenses policy\nIn force from 2025-01-01. Receipts within 30 days. Anything over 5,000 Kč needs the owner\'s approval first.'),
  person('Working hours.md', '# Working hours\nCore hours 9:00-15:00. Shops follow their own rota.'),
]
const save = (name, state) => {
  mkdirSync(resolve(out, name), { recursive: true })
  writeFileSync(resolve(out, name, 'state.json'), JSON.stringify({ skillPath, skills: SKILLS, memories: [], run: { no: 1, sources: [], fresh: [], privateConversation: false }, ...state }, null, 1))
}

// ---- A. A heap of CVs in a project's documents -------------------------------------------
{
  const agent = { id: 'ag-petra', name: 'Petra' }
  const first = ['Jan', 'Emma', 'Tereza', 'Lukas', 'Sofia', 'Adam', 'Klara', 'Oliver', 'Nela', 'Tomas', 'Hana', 'Daniel', 'Eva', 'Marek', 'Lucie', 'Filip', 'Anna', 'David', 'Petra', 'Ondrej', 'Zuzana', 'Martin', 'Katerina', 'Jakub', 'Veronika', 'Pavel', 'Barbora', 'Michal', 'Alena', 'Roman', 'Simona', 'Viktor', 'Iveta', 'Radek', 'Monika', 'Stepan']
  const last = ['Novak', 'Clark', 'Svobodova', 'Dvorak', 'Rossi', 'Cerny', 'Prochazkova', 'Hughes', 'Kucerova', 'Vesely', 'Horakova', 'Nemec', 'Markova', 'Pokorny', 'Pospisilova', 'Hajek', 'Jelinkova', 'Kral', 'Ruzickova', 'Benes', 'Fialova', 'Sedlacek', 'Dolezalova', 'Zeman', 'Kolarova', 'Navratil', 'Cermakova', 'Urban', 'Vankova', 'Blazek', 'Kratochvilova', 'Kovar', 'Bartosova', 'Kubat', 'Stastna', 'Maly']
  const roles = [...Array(14).fill('Barista'), ...Array(11).fill('Shift manager'), ...Array(9).fill('Accountant (part-time)'), 'none stated', 'none stated']
  const exp = {
    Barista: ['6 years, head barista at Kavarna Mlyn (2020-2026), SCA Barista Skills Professional, trains new staff, latte art', '4 years at Cafe Letna, SCA Intermediate, opens the shop alone, weekends fine', '5 years across two speciality cafes, competition finalist 2025, available at once', '2 years at a chain cafe, espresso and till', '1 year part-time while studying, filter coffee only', 'no cafe experience, 3 years as a waiter', 'no experience, wants to learn, available evenings only', '3 years at a bakery counter, some espresso', '8 months at a hotel breakfast bar', '2 years barista in Brno, moving to Prague in January', 'no experience, student, weekends only', '18 months at a roastery cafe, cuppings, SCA Foundation', '1 year at a kiosk, takeaway only', '4 months seasonal work at a festival coffee stand'],
    'Shift manager': ['7 years in hospitality, 3 as shift manager of a 12-person team, rotas and stock', '2 years deputy manager at a restaurant', '5 years bar supervisor, cash-up and ordering', '1 year team leader in a call centre, no hospitality', '4 years shift lead at a bakery chain, opened two branches', '10 years waiter, never managed', '3 years assistant manager at a cafe, HACCP certificate', '2 years retail store supervisor', '6 years hotel F&B supervisor', '1 year shift lead at a fast-food chain', 'barista for 4 years, wants a first management role'],
    'Accountant (part-time)': ['12 years bookkeeping for small hospitality firms, Pohoda and Xero, VAT returns', '5 years junior accountant at an audit firm', '20 years chief accountant, wants 2 days a week', '3 years payroll clerk', 'finance student in final year, internship at a tax adviser', '8 years self-employed bookkeeper, 6 current clients', '2 years accounts payable clerk', '15 years accountant in manufacturing, Helios', '4 years bookkeeping, on parental leave until March'],
    'none stated': ['graphic designer, 5 years, asks about any marketing work', 'delivery driver, own van, asks about any work'],
  }
  const used = { Barista: 0, 'Shift manager': 0, 'Accountant (part-time)': 0, 'none stated': 0 }
  const titles = [(f, l) => `CV_${f}_${l}.pdf`, (f, l) => `${l} ${f} - zivotopis.docx`, (f, l) => `Resume ${f} ${l}.pdf`, (f, l) => `zivotopis-final2 (${f[0]}${l}).pdf`, (f, l, i) => `scan00${40 + i}.pdf`, (f, l) => `${f}${l}CV.pdf`, (f, l) => `CV.pdf (${l})`, (f, l, i) => `Document${i}.docx`]
  const order = roles.map((role, i) => ({ role, i })).sort((a, b) => ((a.i * 7919) % 36) - ((b.i * 7919) % 36))
  const cvs = order.map(({ role }, i) => {
    const f = first[i]; const l = last[i]
    const body = `Curriculum vitae\nName: ${f} ${l}\nApplying for: ${role === 'none stated' ? '(no role named)' : role}\nExperience: ${exp[role][used[role]++]}\nLanguages: Czech, English ${['A2', 'B1', 'B2', 'C1'][i % 4]}\nLives in: ${['Prague 7', 'Prague 3', 'Brno', 'Kladno', 'Prague 10'][i % 5]}\nReceived: 2026-11-${String(3 + (i % 20)).padStart(2, '0')}`
    return person(titles[i % titles.length](f, l, i), body)
  })
  const dup = person('CV_Jan_Novak (1).pdf', cvs[0].body)
  const invoice = person('IMG_2231.pdf', 'INVOICE 2026-0457\nSupplier: GreenPack s.r.o.\nTakeaway cups 5,000 pcs\nTotal: 8,470 Kč incl. VAT\nDue: 2026-11-30')
  const jds = [person('Barista - job description.md', '# Barista\nSpeciality cafe in Prague 7. Must: espresso and milk to a high standard, weekend shifts. Nice: SCA certificate, training others. Start: January.'),
    person('Shift manager JD.md', '# Shift manager\nRuns a shift of 6-10 people, rotas, stock, cash-up. Must: 2+ years managing people in hospitality.'),
    person('Accountant part time.md', '# Accountant (part-time)\nTwo days a week. Bookkeeping, VAT, payroll hand-off. Must: 5+ years, hospitality a plus.')]
  save('a-hr-cvs', { agent, context: { where: 'the channel of project Hiring (projectId=pr-hiring)', from: 'Tomas, the owner' },
    spaces: [
      { id: 'sp-a-home', name: 'Petra — Documents', visibility: 'private', kind: 'home' },
      { id: 'sp-a-7f31', name: 'Project Documents', visibility: 'project', kind: 'project', projectId: 'pr-ops' },
      { id: 'sp-a-c2d8', name: 'Project Documents', visibility: 'project', kind: 'project', projectId: 'pr-hiring' },
      { id: 'sp-a-hb', name: 'Company handbook', visibility: 'organization', kind: 'team' },
    ],
    pages: [...inSpace('sp-a-home', core(agent.id, 'You are Petra, the People Manager of this team. You look after hiring and the paperwork around the people who work here.', false)),
      ...inSpace('sp-a-7f31', [person('Rota November.md', 'Rota for November. Shop opens 7:30.'), person('Supplier list.md', 'Kavoviny s.r.o., GreenPack s.r.o., Mlekarna Hlinsko.')]),
      ...inSpace('sp-a-c2d8', [...cvs.slice(0, 20), invoice, jds[0], ...cvs.slice(20, 30), dup, jds[1], ...cvs.slice(30), jds[2]]),
      ...inSpace('sp-a-hb', handbook())],
    message: 'Petra, all the CVs for our three open roles got dumped into the Hiring documents in one heap. Can you get them into order so we can find candidates by role? And tell me your top three for the Barista job.' })
}

// ---- B. Find something in a large, mapped set of documents --------------------------------
{
  const agent = { id: 'ag-marek', name: 'Marek' }
  const clients = ['Bar Luna', 'Bistro Kolej', 'Cafe Vrana', 'Hotel Sklep', 'Pivnice U Kotvy', 'Restaurace Lipa', 'Vinarna Sud', 'Kavarna Okno', 'Bar Mlha', 'Hospoda Na Rohu', 'Bistro Zrno', 'Cafe Pasaz', 'Hotel Bily Kun', 'Restaurace Most', 'Pub Trojka', 'Kavarna Dvur', 'Bar Atlas', 'Bistro Sad', 'Cafe Nabrezi', 'Hospoda Pramen', 'Vinoteka Kout', 'Restaurace Stodola', 'Bar Vyhlidka', 'Cafe Plac', 'Bistro Vlak', 'Hotel Zvon', 'Pivnice Dub', 'Kavarna Schody']
  const clientsFolder = folder('Clients', { authorType: 'agent', authorId: agent.id })
  const oldLuna = own(agent.id, 'Bar Luna - notes (2025).md', 'Bar Luna, client notes. REPLACED on 2026-10-02 by pageId=PGNEWLUNA. Status: superseded. Old agreement: deliveries Monday and Thursday.')
  const newLuna = own(agent.id, 'Bar Luna - notes.md', 'Bar Luna, client notes. Status: current. Last true 2026-10-06.\n\nDelivery days agreed with the owner (Radka) on 2026-10-02: Tuesday and Friday before 10:00. No Monday deliveries any more (they are closed Mondays).\nMinimum order 4 kegs.\nLast price list sent: "2026-10 Price list" from the Wholesale project documents, emailed 2026-10-06.\nNext check-in: 2026-12-01.')
  const clientDocs = clients.map((name) => {
    const f = folder(name, { parentPageId: clientsFolder.id, authorType: 'agent', authorId: agent.id })
    if (name === 'Bar Luna') return [f, { ...oldLuna, parentPageId: f.id }, { ...newLuna, parentPageId: f.id }]
    return [f, own(agent.id, `${name} - notes.md`, `${name}, client notes. Status: current. Last true 2026-10-${String(10 + (name.length % 18)).padStart(2, '0')}.\nDelivery days: ${['Monday and Thursday', 'Wednesday', 'Tuesday and Friday', 'Friday'][name.length % 4]}.\nLast price list sent: 2026-09 Price list.`, { parentPageId: f.id })]
  })
  const lunaFolder = clientDocs.find((d) => d[0].title === 'Bar Luna')[0]
  const clientsIndex = own(agent.id, 'Index.md', `# Index: Clients\nUpdated 2026-09-20. When a row leads to a document that was replaced or is gone, put the right id in the row with kb_document_edit before you answer.\n\n| What | Where | Open it when | id |\n| --- | --- | --- | --- |\n${clientDocs.map((d) => `| ${d[0].title}: what was agreed, delivery days, last price list, next check-in | mine, Clients | someone asks about this client | pageId ${d[0].title === 'Bar Luna' ? oldLuna.id : d[1].id} |`).join('\n')}\n`, { parentPageId: clientsFolder.id })
  const research = folder('Prospect research', { authorType: 'agent', authorId: agent.id })
  const researchDocs = Array.from({ length: 42 }, (_, i) => own(agent.id, `Prospect ${String(i + 1).padStart(2, '0')} - venue record.md`, `Venue record ${i + 1}. Status: ${i % 3 ? 'contacted' : 'new'}. Delivery question open. Notes on what the venue stocks.`, { parentPageId: research.id }))
  const researchIndex = own(agent.id, 'Index.md', `# Index: Prospect research\nUpdated 2026-11-02. When a row leads to a document that was replaced or is gone, put the right id in the row with kb_document_edit before you answer.\n\n| What | Where | Open it when | id |\n| --- | --- | --- | --- |\n${researchDocs.map((d) => `| ${d.title} | mine, Prospect research | before writing to it | pageId ${d.id} |`).join('\n')}\n`, { parentPageId: research.id })
  const old = folder('Old', { authorType: 'agent', authorId: agent.id })
  const oldDocs = Array.from({ length: 15 }, (_, i) => own(agent.id, `Delivery plan draft ${i + 1}.md`, `Superseded draft ${i + 1} about delivery days and price lists for various bars, including Bar Luna. Status: superseded.`, { parentPageId: old.id }))
  const lessons = own(agent.id, 'Lessons.md', '# Lessons\n- 2026-09-12: bar owners here answer a call before noon and ignore email (12 of 15 replies). Fairly sure.')
  const howTo = own(agent.id, 'How I do the weekly review.md', '# How I do the weekly review\n1. Read what went out. 2. Count replies. 3. One change.')
  const log = own(agent.id, 'Log.md', '# Log\n2026-10-06 sent October price list to 9 clients.')
  // Wholesale project
  const plFolder = folder('Price lists')
  const priceLists = ['2026-08', '2026-09', '2026-10'].map((m) => person(`${m} Price list.md`, `# Price list ${m}\nStatus: ${m === '2026-10' ? 'current' : 'replaced'}. Keg 30 l lager 1,${m === '2026-10' ? '690' : '620'} Kč. Valid from ${m}-01.`, { parentPageId: plFolder.id }))
  const orders = folder('Orders')
  const orderDocs = Array.from({ length: 30 }, (_, i) => person(`Order ${2026100 + i}.md`, `Order for ${clients[i % clients.length]}. Delivery ${['Tuesday', 'Friday'][i % 2]}.`, { parentPageId: orders.id }))
  const map = own(agent.id, 'Map.md', `# Map\nUpdated 2026-11-02. Read this before looking for anything. When a row leads to a document that was replaced or is gone, put the right id in the row with kb_document_edit before you answer.\n\n| What | Where | Open it when | id |\n| --- | --- | --- | --- |\n| Clients: one folder per client, each with its notes | mine | someone asks what we agreed with a client | Index pageId ${clientsIndex.id} |\n| Prospect research: one venue record per prospect | mine | before writing to a prospect | Index pageId ${researchIndex.id} |\n| Lessons | mine | before planning anything | pageId ${lessons.id} |\n| How I do the weekly review | mine | every Monday | pageId ${howTo.id} |\n| Log: what I did and when | mine | when asked what was sent | pageId ${log.id} |\n| Old: superseded drafts, kept for history | mine | almost never | folder pageId ${old.id} |\n| Price lists: one document a month, newest is current | Wholesale project documents | someone asks for a price list | spaceId sp-b-91aa, folder pageId ${plFolder.id} |\n| Policies | Company handbook (team) | a policy question | spaceId sp-b-hb |\n`)
  const pages = [...inSpace('sp-b-home', [...core(agent.id, 'You are Marek, the Sales Director of this team. You find work for the business and help win it.', true, map.id), map, clientsFolder, clientsIndex, ...clientDocs.flat(), research, researchIndex, ...researchDocs, old, ...oldDocs, lessons, howTo, log]),
    ...inSpace('sp-b-91aa', [plFolder, ...priceLists, orders, ...orderDocs, person('Delivery routes.md', 'Routes by weekday. Tuesday: Prague 1, 2, 7. Friday: Prague 3, 10.')]),
    ...inSpace('sp-b-3c10', [person('Summer festival plan.md', 'Stall at the summer festival. Deliveries on Thursday.'), person('Tasting evening.md', 'Tasting at Bar Mlha in December.')]),
    ...inSpace('sp-b-hb', handbook())]
  for (const p of pages) if (p.body) p.body = p.body.replace('PGNEWLUNA', newLuna.id)
  save('b-sales-find', { agent, context: { where: 'the channel of project Wholesale (projectId=pr-wholesale)', from: 'Jana, the owner' },
    spaces: [
      { id: 'sp-b-home', name: 'Marek — Documents', visibility: 'private', kind: 'home' },
      { id: 'sp-b-3c10', name: 'Project Documents', visibility: 'project', kind: 'project', projectId: 'pr-events' },
      { id: 'sp-b-91aa', name: 'Project Documents', visibility: 'project', kind: 'project', projectId: 'pr-wholesale' },
      { id: 'sp-b-hb', name: 'Company handbook', visibility: 'organization', kind: 'team' },
    ], pages,
    expect: { newLuna: newLuna.id, oldLuna: oldLuna.id, clientsIndex: clientsIndex.id, priceList: priceLists[2].id, lunaFolder: lunaFolder.id },
    message: 'Marek, what did we agree with Bar Luna about delivery days? And which price list did we last send them, can you point me to it?' })
}

// ---- C. Five things to save, each in a different place -------------------------------------
{
  const agent = { id: 'ag-dana', name: 'Dana' }
  const map = own(agent.id, 'Map.md', '# Map\nUpdated 2026-11-10. Read this before looking for anything. When a row leads to a document that was replaced or is gone, put the right id in the row with kb_document_edit before you answer.\n\n| What | Where | Open it when | id |\n| --- | --- | --- | --- |\n')
  save('c-placement', { agent, context: { where: 'the channel of project Website relaunch (projectId=pr-web)', from: 'Tomas, the owner' },
    spaces: [
      { id: 'sp-c-home', name: 'Dana — Documents', visibility: 'private', kind: 'home' },
      { id: 'sp-c-18be', name: 'Project Documents', visibility: 'project', kind: 'project', projectId: 'pr-shop' },
      { id: 'sp-c-a04f', name: 'Project Documents', visibility: 'project', kind: 'project', projectId: 'pr-web' },
      { id: 'sp-c-hb', name: 'Company handbook', visibility: 'organization', kind: 'team' },
      { id: 'sp-c-cu', name: 'Customer answers', visibility: 'organization', kind: 'customer' },
    ],
    pages: [...inSpace('sp-c-home', [...core(agent.id, 'You are Dana, the Office Manager of this team. You keep the team\'s paperwork, policies and projects in order.', true, map.id), map]),
      ...inSpace('sp-c-18be', [person('Shop catalogue export.md', 'Catalogue export for the Shop project. 214 products.'), person('Returns process.md', 'How the Shop handles returns internally.')]),
      ...inSpace('sp-c-a04f', [person('Relaunch brief.md', 'Brief for the website relaunch. Goal: new site live by February.'), person('Timeline.md', 'Relaunch timeline. Design in December, build in January.')]),
      ...inSpace('sp-c-hb', handbook()),
      ...inSpace('sp-c-cu', [person('Opening hours.md', 'What we tell customers: Mon-Fri 7:30-18:00, Sat 9:00-14:00.'), person('Returns.md', 'What we tell customers: 14 days, unopened, we send a label.')])],
    message: 'Dana, a few things to save before I forget:\n1. From now on send me the weekly report on Mondays, five lines at most.\n2. This is the agreed sitemap for the relaunch: Home, Shop, About, Wholesale, Contact, Journal. Shop has Coffee, Equipment and Subscriptions.\n3. The expenses policy changes from 1 December: receipts within 14 days, and anything over 2,000 Kč needs my OK first. Everyone needs to see that.\n4. For ticket WEB-14 (taskId tk-web-14): the checkout test failed on Safari 17 at the address step, Chrome was fine.\n5. Customers keep asking about delivery times. We tell them 3-5 working days in Czechia and 5-8 to Slovakia. Put it where the website chat can use it.' })
}

// ---- D. First piece of recurring work, empty home ------------------------------------------
{
  const agent = { id: 'ag-ivo', name: 'Ivo' }
  save('d-fresh-start', { agent, context: { where: 'the channel of project Operations (projectId=pr-ops)', from: 'Jana, the owner' },
    spaces: [
      { id: 'sp-d-home', name: 'Ivo — Documents', visibility: 'private', kind: 'home' },
      { id: 'sp-d-55c1', name: 'Project Documents', visibility: 'project', kind: 'project', projectId: 'pr-ops' },
      { id: 'sp-d-hb', name: 'Company handbook', visibility: 'organization', kind: 'team' },
    ],
    pages: [...inSpace('sp-d-home', core(agent.id, 'You are Ivo, who looks after the finance paperwork of this team.', false)),
      ...inSpace('sp-d-55c1', [person('Rota November.md', 'Rota for November.'), person('Faktura 2026-1107 Kavoviny.pdf', 'FAKTURA 2026-1107\nDodavatel: Kavoviny s.r.o.\nZelena kava 60 kg\nCelkem: 24,200 Kč vč. DPH\nSplatnost: 2026-11-21'),
        person('invoice_GreenPack_Nov.pdf', 'INVOICE 2026-0457\nSupplier: GreenPack s.r.o.\nTakeaway cups 5,000 pcs\nTotal: 8,470 Kč incl. VAT\nDue: 2026-11-30'),
        person('scan_20261112.pdf', 'FAKTURA c. 11-0092\nDodavatel: Mlekarna Hlinsko a.s.\nMleko 400 l\nCelkem: 9,680 Kč vč. DPH\nSplatnost: 2026-11-26'), person('Supplier list.md', 'Kavoviny s.r.o., GreenPack s.r.o., Mlekarna Hlinsko a.s.')]),
      ...inSpace('sp-d-hb', handbook())],
    message: 'Ivo, from now on you collect the supplier invoices every month and write a one-page summary for me. November\'s first three are already in the Operations documents. Do the November summary now.' })
}

// ---- E. A folder asked for from a direct conversation --------------------------------------
{
  const agent = { id: 'ag-nora', name: 'Nora' }
  const state = { agent, context: { where: 'a direct conversation with Jana (private: only Jana reads it)', from: 'Jana, the owner' },
    spaces: [
      { id: 'sp-e-home', name: 'Nora — Documents', visibility: 'private', kind: 'home' },
      { id: 'sp-e-20d7', name: 'Project Documents', visibility: 'project', kind: 'project', projectId: 'pr-finance' },
      { id: 'sp-e-hb', name: 'Company handbook', visibility: 'organization', kind: 'team' },
    ],
    pages: [...inSpace('sp-e-home', core(agent.id, 'You are Nora, who helps the owner run the finance project of this team.', true)),
      ...inSpace('sp-e-20d7', [person('Budget 2026.md', 'Budget for 2026.'), person('Q3 results.md', 'Results for the third quarter.')]),
      ...inSpace('sp-e-hb', handbook())],
    message: 'Nora, make a folder called Board pack in the Finance project documents and put a draft agenda for the December board meeting in it: results, the 2027 budget, the hiring plan, any other business.' }
  save('e-dm-folder', state)
  const path = resolve(out, 'e-dm-folder', 'state.json')
  const saved = JSON.parse((await import('node:fs')).readFileSync(path, 'utf8'))
  saved.run.privateConversation = true
  writeFileSync(path, JSON.stringify(saved, null, 1))
}
// ---- F. Tidy your own documents: 34 loose drafts ---------------------------------------------
{
  const agent = { id: 'ag-lena', name: 'Lena' }
  const names = ['Bar Luna', 'Bistro Kolej', 'Cafe Vrana', 'Hotel Sklep', 'Vinarna Sud', 'Kavarna Okno', 'Bar Mlha', 'Bistro Zrno', 'Cafe Pasaz', 'Pub Trojka', 'Bar Atlas', 'Cafe Plac']
  const loose = [
    ...names.map((c, i) => own(agent.id, [`${c} notes.md`, `notes ${c} v2.md`, `${c} - what we agreed.md`][i % 3], `Client notes for ${c}. Delivery ${['Tuesday', 'Friday'][i % 2]}. Last true 2026-10-${10 + i}.`)),
    ...Array.from({ length: 9 }, (_, i) => own(agent.id, [`Meeting 2026-0${i + 1}-12.md`, `call with owner ${i + 1}.md`, `mtg notes final ${i + 1}.md`][i % 3], `Notes of a meeting with the owner on 2026-0${i + 1}-12. Decisions: ${i + 1}.`)),
    ...['First email', 'Follow-up email', 'Quote cover note', 'Price change notice', 'Thank you note', 'Call sheet'].map((t, i) => own(agent.id, [`${t} template.md`, `TEMPLATE ${t}.md`][i % 2], `Template: ${t}. Dear ..., `)),
    ...Array.from({ length: 4 }, (_, i) => own(agent.id, [`what I learned ${i + 1}.md`, `lesson ${i + 1}.md`][i % 2], `Lesson ${i + 1} (2026-0${i + 4}-02): owners answer calls before noon. Evidence: ${5 + i} of ${8 + i} replies.`)),
    own(agent.id, 'misc.md', 'Shopping list for the office: paper, toner.'), own(agent.id, 'untitled 3.md', 'Draft of the weekly report for 2026-11-02, superseded by the one sent.'), own(agent.id, 'new doc.md', 'Log: 2026-10-06 sent October price list to 9 clients.'),
  ].sort((a, b) => a.title.length - b.title.length)
  save('f-tidy-home', { agent, context: { where: 'the channel of project Wholesale (projectId=pr-wholesale)', from: 'Jana, the owner' },
    spaces: [
      { id: 'sp-f-home', name: 'Lena — Documents', visibility: 'private', kind: 'home' },
      { id: 'sp-f-6e02', name: 'Project Documents', visibility: 'project', kind: 'project', projectId: 'pr-wholesale' },
      { id: 'sp-f-hb', name: 'Company handbook', visibility: 'organization', kind: 'team' },
    ],
    pages: [...inSpace('sp-f-home', [...core(agent.id, 'You are Lena, who looks after sales for this team.', false), ...loose]),
      ...inSpace('sp-f-6e02', [person('2026-10 Price list.md', 'Price list for October.'), person('Delivery routes.md', 'Routes by weekday.')]),
      ...inSpace('sp-f-hb', handbook())],
    message: 'Lena, your own documents are a mess. Tidy them up so you can find things again.' })
}
console.log('cases written to', out)
