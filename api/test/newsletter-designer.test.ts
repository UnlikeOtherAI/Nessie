import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_DEFAULT_STYLE,
  NEWSLETTER_DESIGNER_TOOL_NAMES,
  NEWSLETTER_EMPTY_BRAND,
  NewsletterDesignerChatRequestSchema,
  NewsletterDesignerOperationSchema,
  applyNewsletterDesignerOperation,
  newsletterBlocks,
  type AuthorizedActionContext,
  type NewsletterDesignerOperation,
  type NewsletterDesignerState,
  type NewsletterEmailDocument,
} from '@nessie/schemas'
import { ProviderHttpError, type ModelClient } from '@nessie/runtime'
import Fastify, { type FastifyReply } from 'fastify'

import { registerCommsNewsletterDesignerRoutes } from '../src/routes/comms/newsletter-designer.js'
import type { RouteDeps } from '../src/routes/types.js'
import { buildNewsletterDesignerContext, streamNewsletterDesignerChat } from '../src/services/newsletter-designer.js'

// The newsletter designer's chat (docs/standards/newsletter.md → "Agents"),
// with a scripted model in place of a real one: what the model is shown, what
// each tool call becomes on the canvas, how a refusal reaches the model for it
// to correct, and who may ask. No real model answers anywhere in this file.

const PICTURE = '11111111-1111-4111-8111-111111111111'
const ORIGIN = 'https://admin.example.test'

const email = (): NewsletterEmailDocument => ({
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
  content: [
    { type: 'Heading', props: { id: 'title', align: 'left', level: 'h1', text: 'October news from the roastery' } },
    { type: 'Text', props: { id: 'intro', html: '<p>New <strong>beans</strong> are in.</p>' } },
  ],
})

const request = (content: string, extra: Record<string, unknown> = {}) => NewsletterDesignerChatRequestSchema.parse({
  messages: [{ role: 'user', content }],
  document: email(),
  subject: 'New beans',
  previewText: '',
  ...extra,
})

const sse = (frames: unknown[]): Response => {
  const encoder = new TextEncoder()
  let sent = false
  const reader = {
    read: async () => {
      if (sent) return { done: true, value: undefined }
      sent = true
      const body = `${frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('')}data: [DONE]\n\n`
      return { done: false, value: encoder.encode(body) }
    },
    releaseLock: () => {},
  }
  return { body: { getReader: () => reader } } as unknown as Response
}

/** A turn that calls tools, as an OpenAI-compatible stream carries them. */
const calls = (...toolCalls: Array<[name: string, args: unknown]>): Response =>
  sse(toolCalls.map(([name, args], index) => ({
    choices: [{ delta: { tool_calls: [{
      function: { arguments: typeof args === 'string' ? args : JSON.stringify(args), name },
      id: `call_${name}_${index}`,
      index,
    }] } }],
  })))

const says = (content: string): Response => sse([{ choices: [{ delta: { content } }] }])

const fakeReply = (): { chunks: string[]; reply: FastifyReply } => {
  const chunks: string[] = []
  const raw = {
    writeHead: () => raw,
    write: (chunk: string) => { chunks.push(chunk); return true },
    end: () => {},
    socket: { setNoDelay: () => {} },
  }
  // A designer logs the failures it reports into the stream; these fakes keep that quiet.
  const log = { error: () => {}, warn: () => {} }
  return { chunks, reply: { log, raw } as unknown as FastifyReply }
}

type Sent = {
  max_completion_tokens?: number
  messages: Array<{ content: string | null; role: string; tool_call_id?: string }>
  model: string
  tools: unknown[]
}
type Scriptable = { fetchCompletion: (body: Sent) => Promise<Response> }

const scripted = (script: Array<Response | Error>) => {
  const sent: Sent[] = []
  const modelClient = {
    chatModel: 'test-chat-model',
    fetchCompletion: async (body: Sent) => {
      // The loop appends to one array: keep what this turn was actually sent.
      sent.push({ ...body, messages: body.messages.map((message) => ({ ...message })) })
      const next = script.shift() ?? says('')
      if (next instanceof Error) throw next
      return next
    },
    // The connector publishes the model's completion capacity; the route asks for all of it.
    getCapabilities: async () => ({ effectiveSnapshot: { maxOutputTokens: 384_000 } }),
    usage: { record: () => {} },
  } as unknown as ModelClient
  return { modelClient, sent }
}

const actor = (organizationId: string, userId: string, teamId?: string): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId },
  tenant: { organizationId, ...(teamId ? { teamId } : {}) },
  actionContext: { requestId: `req-${randomUUID()}` },
} as AuthorizedActionContext)

const events = (chunks: readonly string[]) => chunks.map((chunk) => {
  const [, event = '', data = '{}'] = /^event: (.*)\ndata: (.*)\n\n$/s.exec(chunk) ?? []
  return { event, data: JSON.parse(data) as Record<string, unknown> }
})

const chat = async (
  input: ReturnType<typeof request>,
  script: Array<Response | Error>,
) => {
  const { modelClient, sent } = scripted(script)
  const { chunks, reply } = fakeReply()
  await streamNewsletterDesignerChat(reply, input, modelClient, {
    actorContext: actor(randomUUID(), randomUUID()),
    ledgerIdentity: null,
    model: 'test-chat-model',
    modelProvider: 'openai',
    prisma: {} as PrismaClient,
    systemComponent: 'newsletter-designer',
  }, {}, NEWSLETTER_EMPTY_BRAND)
  const streamed = events(chunks)
  const operations = streamed.filter((frame) => frame.event === 'tool_call.done')
    .map((frame) => NewsletterDesignerOperationSchema.parse(frame.data['args']))
  return { sent, streamed, operations }
}

/** The canvas after the operations the browser was sent, made with the function the browser uses. */
const canvasAfter = (operations: readonly NewsletterDesignerOperation[]): NewsletterDesignerState =>
  operations.reduce<NewsletterDesignerState>((state, operation) => {
    const applied = applyNewsletterDesignerOperation(state, operation)
    return applied.ok ? applied.state : assert.fail(applied.reason)
  }, { document: email(), subject: 'New beans', previewText: '' })

test('the model is shown the email with its block ids, its text as markup, and the pictures it may place', () => {
  const prompt = buildNewsletterDesignerContext(request('shorter heading', {
    pictures: [{ id: PICTURE, name: 'roastery "front".jpg' }],
  }))
  assert.doesNotMatch(prompt, /You are the newsletter designer/)
  assert.match(prompt, /"id": "title"/)
  assert.match(prompt, /"text": "New \*\*beans\*\* are in\."/)
  assert.doesNotMatch(prompt, /<strong>|<p>/, 'the model reads markup, the form it answers in')
  assert.match(prompt, new RegExp(`- ${PICTURE}: "roastery \\\\"front\\\\"\\.jpg"`))
  assert.match(buildNewsletterDesignerContext(request('x')), /## Pictures\nNone are listed\./)
  assert.doesNotMatch(prompt, /Not made on the canvas/)
  // What the canvas could not make last turn is said once, for the model to correct.
  const corrected = buildNewsletterDesignerContext(request('x', { notApplied: ['There is no block "cta". The blocks are: title, intro.'] }))
  assert.match(corrected, /## Not made on the canvas\n[^\n]+\n- There is no block "cta"\./)
})

test('a request in any language or spelling reaches the model as written, and its calls edit the canvas', async () => {
  // The server reads no meaning from the words: the same calls make the same email whatever was asked, and how.
  const asked = [
    'make it warmer and add a button to the menu',
    'udělej to vřelejší a přidej tlačítko na menu',
    'pls mak it warmr n ad a buton 2 the menu thx',
    'mach das bitte herzlicher, und pack nen Button zur Speisekarte rein',
  ]
  const canvases: NewsletterDesignerState[] = []
  for (const content of asked) {
    const { operations, sent, streamed } = await chat(request(content), [
      calls(
        ['email_update_block', { id: 'intro', text: 'Dear friends,\n\nthe **new beans** are in, and we saved you a cup.' }],
        ['email_insert_block', { block: { type: 'Button', label: 'See the menu', url: 'https://acme.example/menu' }, after: 'intro' }],
      ),
      says('Warmer words, and a button to the menu under them.'),
    ])
    assert.deepEqual(sent[0]?.messages.at(-1), { role: 'user', content })
    assert.equal(sent[0]?.messages[0]?.role, 'system')
    assert.doesNotMatch(sent[0]?.messages[0]?.content ?? '', /New beans/)
    assert.equal(sent[0]?.messages[1]?.role, 'user')
    assert.match(sent[0]?.messages[1]?.content ?? '', /New beans/)
    assert.deepEqual((sent[0]?.tools as Array<{ function: { name: string } }>).map((tool) => tool.function.name),
      [...NEWSLETTER_DESIGNER_TOOL_NAMES, 'email_list_designs', 'email_use_design'])
    assert.equal(sent[0]?.model, 'test-chat-model')
    assert.deepEqual(operations.map((operation) => operation.op), ['update', 'insert'])
    assert.deepEqual(streamed.map((frame) => frame.event), ['tool_call.done', 'tool_call.done', 'text.delta', 'done'])
    assert.equal(streamed.find((frame) => frame.event === 'text.delta')?.data['content'], 'Warmer words, and a button to the menu under them.')
    // A new block's id is the server's, so the model and the canvas name the same block.
    const [, inserted] = operations
    assert.ok(inserted?.op === 'insert')
    const id = inserted.block.props.id
    assert.match(sent[1]?.messages.at(-1)?.content ?? '', new RegExp(`^Added as ${id} \\(Button\\)\\.$`))
    const canvas = canvasAfter(operations)
    assert.deepEqual(canvas.document.content.map((entry) => entry.type), ['Heading', 'Text', 'Button'])
    // New ids differ by request; everything else is the same email.
    canvases.push({ ...canvas, document: JSON.parse(JSON.stringify(canvas.document).replaceAll(id, 'new')) as NewsletterEmailDocument })
  }
  for (const canvas of canvases) assert.deepEqual(canvas, canvases[0])
  assert.deepEqual(canvases[0]?.document.content[1]?.props, {
    id: 'intro', html: '<p>Dear friends,</p><p>the <strong>new beans</strong> are in, and we saved you a cup.</p>',
  })
})

test('the model is told the blocks there are, the ones that hold others among them', async () => {
  const { sent } = await chat(request('hi'), [says('Hello.')])
  const rules = sent[0]?.messages[0]?.content ?? ''
  for (const kind of [...NEWSLETTER_BLOCK_TYPES]) assert.match(rules, new RegExp(`\\b${kind}\\b`), kind)
  assert.match(rules, /Section is a band of colour across the email, or a box, and goes only in the email itself/)
  assert.match(rules, /name that setting null/)
})

test('an element, a Card and a cleared setting reach the canvas, however the request is worded', async () => {
  // A heading with a colour of its own, which the request takes back.
  const coloured = (): NewsletterEmailDocument => {
    const document = email()
    const [title] = document.content
    assert.ok(title?.type === 'Heading')
    title.props.color = '#b45309'
    return document
  }
  const asked = [
    'add a hero with our offer, a card with the opening hours, and drop the heading colour',
    'přidej hero s nabídkou, kartu s otevírací dobou a zruš barvu nadpisu',
    'pls ad a hero w/ the ofer + a kard w opening hrs, n lose the heding colr',
    'füg bitte nen Hero mit dem Angebot ein, ne Karte mit den Öffnungszeiten und nimm die Farbe vom Titel weg',
  ]
  const canvases: string[] = []
  for (const content of asked) {
    const { operations, sent } = await chat(request(content, { document: coloured() }), [
      calls(
        ['email_insert_block', { block: { type: 'Hero', heading: 'Two cups for one', buttonLabel: 'Come by',
          stockId: 'food/hero-1', alt: 'A table of coffee' }, before: 'title' }],
        ['email_insert_block', { block: { type: 'Card', background: '#f3ead8', blocks: [
          { type: 'Heading', text: 'Opening hours', level: 'h3' },
          { type: 'Table', rows: [{ label: 'Mon–Fri', value: '7–18' }, { label: 'Sat', value: '8–14' }] },
        ] }, after: 'intro' }],
        ['email_update_block', { id: 'title', color: null }],
      ),
      says('Done.'),
    ])
    assert.deepEqual(sent[0]?.messages.at(-1), { role: 'user', content })
    assert.deepEqual(operations.map((operation) => operation.op), ['insert', 'insert', 'update'])
    assert.deepEqual(operations[2], { op: 'update', id: 'title', props: { color: null } })
    const canvas = operations.reduce<NewsletterDesignerState>((state, operation) => {
      const applied = applyNewsletterDesignerOperation(state, operation)
      return applied.ok ? applied.state : assert.fail(applied.reason)
    }, { document: coloured(), subject: 'New beans', previewText: '' })
    assert.deepEqual(canvas.document.content.map((entry) => entry.type), ['Hero', 'Heading', 'Text', 'Card'])
    const [hero, title, , card] = canvas.document.content
    assert.ok(hero?.type === 'Hero' && hero.props.stockId === 'food/hero-1' && hero.props.shade === 'dark')
    assert.ok(title?.type === 'Heading')
    assert.equal('color' in title.props, false, 'a setting named null is left out, as if nobody had chosen it')
    assert.ok(card?.type === 'Card')
    assert.deepEqual(card.props.blocks.map((entry) => entry.type), ['Heading', 'Table'])
    // New ids differ by request; everything else is the same email.
    const ids = newsletterBlocks(canvas.document).map((entry) => entry.props.id).filter((id) => !['title', 'intro'].includes(id))
    canvases.push(ids.reduce((json, id, index) => json.replaceAll(id, `new-${index}`), JSON.stringify(canvas.document)))
  }
  for (const canvas of canvases) assert.equal(canvas, canvases[0])
})

test('a call that cannot be made is answered with why, the canvas is not told, and the model corrects itself', async () => {
  const { operations, sent, streamed } = await chat(request('zkrať nadpis'), [
    calls(['email_update_block', { id: 'Heading-1', text: 'Říjen' }]),
    calls(['email_update_block', { id: 'title', text: 'Říjen', colour: 'red' }]),
    calls(['email_update_block', { id: 'title', text: 'Říjen' }]),
    says('Nadpis je kratší.'),
  ])
  const answers = (turn: number) => sent[turn]?.messages.filter((message) => message.role === 'tool').map((message) => message.content)
  assert.deepEqual(answers(1), ['Not changed: There is no block "Heading-1". The blocks are: title, intro.'])
  assert.match(answers(2)?.[1] ?? '', /^Not changed: .*A Heading block takes: text, level, align, color\.$/)
  assert.deepEqual(answers(3)?.[2], 'Changed.')
  // Only the change that could be made reached the canvas.
  assert.deepEqual(operations, [{ op: 'update', id: 'title', props: { text: 'Říjen' } }])
  assert.deepEqual(streamed.map((frame) => frame.event), ['tool_call.done', 'text.delta', 'done'])
})

test('later calls build on earlier ones: the server keeps the email as the turn has made it', async () => {
  const { modelClient, sent } = scripted([])
  const { chunks, reply } = fakeReply()
  // The model's second turn names the block its first turn made, by the id the first answer gave it.
  let turn = 0
  ;(modelClient as unknown as Scriptable).fetchCompletion = async (body) => {
    sent.push({ ...body, messages: body.messages.map((message) => ({ ...message })) })
    turn += 1
    if (turn === 1) return calls(['email_insert_block', { block: { type: 'Columns' }, after: 'intro' }])
    const told = body.messages.at(-1)?.content ?? ''
    const columns = /Added as (\S+) \(Columns/.exec(told)?.[1] ?? 'unknown'
    if (turn === 2) {
      return calls(
        ['email_insert_block', { block: { type: 'Picture', pictureId: PICTURE, alt: 'The roastery' }, into: { block: columns, side: 'left' } }],
        ['email_insert_block', { block: { type: 'Text', text: 'Roasted on *Monday*.' }, into: { block: columns, side: 'right' } }],
        ['email_set_subject', { subject: 'Fresh from the roaster' }],
        ['email_set_style', { fontFamily: 'lora', accentColor: '#b45309' }],
      )
    }
    return says('Done.')
  }
  await streamNewsletterDesignerChat(reply, request('two columns: picture left, a line right', {
    pictures: [{ id: PICTURE, name: 'roastery.jpg' }],
  }), modelClient, {
    actorContext: actor(randomUUID(), randomUUID()), ledgerIdentity: null, model: 'test-chat-model', modelProvider: 'openai',
    prisma: {} as PrismaClient, systemComponent: 'newsletter-designer',
  }, {}, NEWSLETTER_EMPTY_BRAND)
  const operations = events(chunks).filter((frame) => frame.event === 'tool_call.done')
    .map((frame) => NewsletterDesignerOperationSchema.parse(frame.data['args']))
  assert.deepEqual(operations.map((operation) => operation.op), ['insert', 'insert', 'insert', 'meta', 'style'])
  const canvas = canvasAfter(operations)
  const columns = canvas.document.content[2]
  assert.ok(columns?.type === 'Columns')
  assert.deepEqual([columns.props.left.map((child) => child.type), columns.props.right.map((child) => child.type)], [['Picture'], ['Text']])
  assert.deepEqual([canvas.subject, canvas.document.root.props.fontFamily, canvas.document.root.props.accentColor],
    ['Fresh from the roaster', 'Lora', '#b45309'])
  assert.equal(sent.length, 3)
})

test('a picture nobody listed is refused, and arguments that are not JSON are too', async () => {
  const stranger = '33333333-3333-4333-8333-333333333333'
  const { operations, sent } = await chat(request('add our shop photo', { pictures: [{ id: PICTURE, name: 'shop.jpg' }] }), [
    calls(['email_insert_block', { block: { type: 'Picture', pictureId: stranger } }], ['email_remove_block', '{"id": "intro"']),
    calls(['email_insert_block', { block: { type: 'Picture', pictureId: PICTURE, alt: 'Our shop' } }]),
    says('Added.'),
  ])
  assert.deepEqual(sent[1]?.messages.filter((message) => message.role === 'tool').map((message) => message.content), [
    `Not changed: "${stranger}" is not one of the pictures listed. Use a listed id, or leave pictureId out.`,
    'Not changed: the arguments are not JSON.',
  ])
  assert.equal(operations.length, 1)
  assert.ok(operations[0]?.op === 'insert' && operations[0].block.type === 'Picture' && operations[0].block.props.pictureId === PICTURE)
})

test('an edit without words is a result; a turn with neither is an error; a refusal of credit is named', async () => {
  const silentEdit = await chat(request('remove the intro'), [calls(['email_remove_block', { id: 'intro' }]), says('')])
  assert.deepEqual(silentEdit.streamed.map((frame) => frame.event), ['tool_call.done', 'done'])

  const nothing = await chat(request('hello?'), [says('')])
  assert.deepEqual(nothing.streamed, [{ event: 'error', data: { code: 'UNAVAILABLE' } }, { event: 'done', data: {} }])

  const onlyRefused = await chat(request('remove it'), [calls(['email_remove_block', { id: 'gone' }]), says('')])
  assert.deepEqual(onlyRefused.streamed.map((frame) => frame.event), ['error', 'done'])

  const broke = await chat(request('anything'), [new ProviderHttpError(
    'openai-compatible chat request failed with HTTP 402',
    { creditRefusal: 'ledger', providerCode: 'budget_exceeded', statusCode: 402 },
  )])
  assert.deepEqual(broke.streamed, [{ event: 'error', data: { code: 'CREDITS_EXHAUSTED' } }, { event: 'done', data: {} }])
})

test('every new change is made, however many turns it takes', async () => {
  const { sent, operations } = await chat(request('keep going'), Array.from({ length: 20 }, (_, index) =>
    calls(['email_set_subject', { subject: `Subject ${index}` }])))
  // The twenty changes, then the turn in which the model stops calling.
  assert.equal(sent.length, 21)
  assert.equal(operations.length, 20)
})

test('a model that only repeats the same change is stopped', async () => {
  const { sent } = await chat(request('znovu a znovu pls'), Array.from({ length: 20 }, () =>
    calls(['email_set_subject', { subject: 'Nové zrno' }])))
  // The change, then three turns that add nothing.
  assert.equal(sent.length, 4)
})

// ─── The route ─────────────────────────────────────────────────────────────

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('the route answers a member of the selected Clients team, from the admin, and nobody else', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const person = (name: string) => prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@example.test` } })
  const [member, outsider] = await Promise.all([person('member'), person('outsider')])
  const organization = await prisma.organization.create({ data: { name: `nl-designer-${suffix}` } })
  const project = await prisma.project.create({ data: { name: `Acme ${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Customer service', projectId: project.id } })
  // A team's member is a live member of its organisation too: a member it deactivated reaches nothing.
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'member', userId: member.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: member.id } })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [member.id, outsider.id] } } })
    await prisma.$disconnect()
  })

  let current = actor(organization.id, member.id, team.id)
  const app = Fastify({ logger: false })
  registerCommsNewsletterDesignerRoutes(app, {
    allowedCorsOrigins: new Set([ORIGIN]),
    config: { mode: 'local', model: { provider: 'openai' } },
    isJsonContentType: () => true,
    ledgerIdentity: null,
    parseHeaderValue: (value: string | undefined) => value,
    prisma,
    requireActorContext: () => current,
    requireUserActor: () => true,
    // No model client: a request that passes every gate stops at this 500, so
    // the status alone says which gate a request reached.
    sharedModelClient: null,
    teamHostBaseDomain: null,
  } as unknown as RouteDeps)
  t.after(() => app.close())
  const post = (payload: unknown, headers: Record<string, string> = { origin: ORIGIN }) =>
    app.inject({ method: 'POST', url: '/api/v1/comms/newsletter/designer/chat', headers, payload: payload as object })
  const body = { messages: [{ role: 'user', content: 'zkrať nadpis' }], document: email(), subject: 'New beans', previewText: '' }
  const code = (response: Awaited<ReturnType<typeof post>>) => response.json<{ error: { code: string } }>().error.code

  const unconfigured = await post(body)
  assert.deepEqual([unconfigured.statusCode, code(unconfigured)], [500, 'MODEL_CLIENT_NOT_CONFIGURED'])
  const crossSite = await post(body, {})
  assert.deepEqual([crossSite.statusCode, code(crossSite)], [403, 'ORIGIN_FORBIDDEN'])
  for (const invalid of [
    { ...body, document: { content: [] } },
    { ...body, document: { ...email(), content: [...email().content, email().content[0]] } },
    { ...body, subject: 'x'.repeat(201) },
    { ...body, campaignId: randomUUID() },
  ]) {
    const refused = await post(invalid)
    assert.deepEqual([refused.statusCode, code(refused)], [400, 'VALIDATION_ERROR'])
  }
  // Somebody who is not in the selected team, and somebody with no team selected, have no email to design.
  for (const stranger of [actor(organization.id, outsider.id, team.id), actor(organization.id, member.id)]) {
    current = stranger
    const refused = await post(body)
    assert.deepEqual([refused.statusCode, code(refused)], [404, 'NOT_FOUND'])
  }
})

runDatabaseTest('a member\'s request is streamed with the changes for the canvas', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const member = await prisma.user.create({ data: { displayName: 'member', email: `member-${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `nl-designer-${suffix}` } })
  const project = await prisma.project.create({ data: { name: `Acme ${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Customer service', projectId: project.id } })
  // A team's member is a live member of its organisation too: a member it deactivated reaches nothing.
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'member', userId: member.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: member.id } })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: member.id } })
    await prisma.$disconnect()
  })
  const { modelClient, sent } = scripted([
    calls(['email_update_block', { id: 'title', text: 'Říjen v pražírně' }]),
    says('Nadpis je kratší.'),
  ])
  const app = Fastify({ logger: false })
  registerCommsNewsletterDesignerRoutes(app, {
    allowedCorsOrigins: new Set([ORIGIN]),
    config: { mode: 'local', model: { provider: 'openai' } },
    isJsonContentType: () => true,
    ledgerIdentity: null,
    parseHeaderValue: (value: string | undefined) => value,
    prisma,
    requireActorContext: () => actor(organization.id, member.id, team.id),
    requireUserActor: () => true,
    sharedModelClient: modelClient,
    teamHostBaseDomain: null,
  } as unknown as RouteDeps)
  t.after(() => app.close())

  // Over a real socket, as a browser reads it: the stream is written to the raw response.
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const response = await fetch(`${address}/api/v1/comms/newsletter/designer/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({
      messages: [{ role: 'user', content: 'zkrať nadpis' }], document: email(), subject: 'New beans', previewText: '',
    }),
  })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/)
  const streamed = events((await response.text()).split(/(?<=\n\n)/).filter(Boolean))
  assert.deepEqual(streamed.map((frame) => frame.event), ['tool_call.done', 'text.delta', 'done'])
  assert.deepEqual(streamed[0]?.data['args'], { op: 'update', id: 'title', props: { text: 'Říjen v pražírně' } })
  assert.equal(sent.length, 2)
  // Every turn asks for the model's whole published output, never a fixed 4,096.
  assert.deepEqual(sent.map((body) => body.max_completion_tokens), [384_000, 384_000])
  assert.doesNotMatch(sent[0]?.messages[0]?.content ?? '', /October news from the roastery/)
  assert.equal(sent[0]?.messages[1]?.role, 'user')
  assert.match(sent[0]?.messages[1]?.content ?? '', /October news from the roastery/)
})
