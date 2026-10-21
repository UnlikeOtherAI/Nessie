// The organisation the Digiteq document's screenshots are taken of.
//
// Every scene exists because a paragraph of `docs/sales/digiteq/` claims
// something, and a claim with no screen behind it is the thing that document
// must not contain. The engineering detail is automotive because the reader is
// an automotive software house; the rows themselves are ordinary Nessie rows,
// written into the schema the running admin reads, so a picture cannot drift
// from what the product does without this fixture breaking first.
//
// The people, the machines, the supplier and the part numbers are invented and
// say so in their domain (`digiteq.example`). No Digiteq data is used.
import { PrismaClient } from '@prisma/client'

/** The bootstrap tenant the API provisions on a fresh database. */
export const TENANT = {
  channelId: '00000000-0000-4000-8000-000000000004',
  organizationId: '00000000-0000-4000-8000-000000000001',
  projectId: '00000000-0000-4000-8000-000000000002',
  teamId: '00000000-0000-4000-8000-000000000003',
}

const DOMAIN = 'digiteq.example'

export const IDS = {
  eliska: 'a1000000-0000-4000-8000-000000000001',
  radek: 'a1000000-0000-4000-8000-000000000002',
  nina: 'a1000000-0000-4000-8000-000000000003',
  oskar: 'a1000000-0000-4000-8000-000000000004',

  loggerChannel: 'b1000000-0000-4000-8000-000000000001',
  benchChannel: 'b1000000-0000-4000-8000-000000000002',
  mailChannel: 'b1000000-0000-4000-8000-000000000003',

  loggerThread: 'c1000000-0000-4000-8000-000000000001',
  benchThread: 'c1000000-0000-4000-8000-000000000002',
  mailThread: 'c1000000-0000-4000-8000-000000000003',
  researchThread: 'c1000000-0000-4000-8000-000000000004',

  mailConversation: 'd1000000-0000-4000-8000-000000000001',
  mailbox: 'e1000000-0000-4000-8000-000000000001',

  specPage: 'f1000000-0000-4000-8000-000000000001',
  bringUpPage: 'f1000000-0000-4000-8000-000000000002',
  decisionPage: 'f1000000-0000-4000-8000-000000000003',
  testReportPage: 'f1000000-0000-4000-8000-000000000004',

  macExecutor: '91000000-0000-4000-8000-000000000001',
  winExecutor: '91000000-0000-4000-8000-000000000002',
  linuxExecutor: '91000000-0000-4000-8000-000000000003',
}

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000)

/**
 * Agents carry people's names and job titles on purpose: the document's claim
 * is that they sit at the same level as any other member of staff, and the
 * roster is where a reader checks that.
 */
const agentSeed = [
  {
    avatarBackgroundColor: '#2f6fd9',
    id: IDS.eliska,
    mailbox: 'eliska.rybova',
    model: 'deepseek/deepseek-reasoner',
    name: 'Eliška Rybová',
    role: 'Requirements & Specification',
    systemPrompt: 'Keep the diagnostic interface specification true to the code. Every requirement carries its source and its ASIL classification. When a decision is taken in a thread or a call, write it into the specification the same day and say in the document who decided it.',
  },
  {
    avatarBackgroundColor: '#1f8f57',
    id: IDS.radek,
    mailbox: 'radek.bily',
    model: 'deepseek/deepseek-reasoner',
    name: 'Radek Bílý',
    role: 'Embedded Software',
    systemPrompt: 'Take tickets from In development on the Diagnostic Logger board, work them on the paired bench machine, and open the change for review on the branch the ticket names. Never widen a ticket\'s scope without asking the person who wrote it.',
  },
  {
    avatarBackgroundColor: '#c2541f',
    id: IDS.nina,
    mailbox: 'nina.dolejsi',
    model: 'deepseek/deepseek-flash',
    name: 'Nina Dolejší',
    role: 'Test & Integration',
    systemPrompt: 'Run the HIL regression after every merge to the logger stack. Report pass, fail and flake separately, and raise a ticket for anything that fails twice in a row.',
  },
  {
    avatarBackgroundColor: '#6a4fcf',
    id: IDS.oskar,
    mailbox: 'oskar.vavra',
    model: 'deepseek/deepseek-reasoner',
    name: 'Oskar Vávra',
    role: 'Technology Research',
    systemPrompt: 'Answer technology questions with evidence: datasheets, errata, standards and licences, each cited. Say plainly when the evidence does not settle the question.',
  },
]

const peopleSeed = [
  { displayName: 'Petra Kolářová', email: `petra.kolarova@${DOMAIN}`, key: 'petra' },
  { displayName: 'Tomáš Beneš', email: `tomas.benes@${DOMAIN}`, key: 'tomas' },
  { displayName: 'Lucie Marešová', email: `lucie.maresova@${DOMAIN}`, key: 'lucie' },
]

const ensureUser = async (prisma, { displayName, email }) => {
  const existing = await prisma.user.findFirst({ where: { email } })
  if (existing) return existing
  return prisma.user.create({ data: { displayName, email } })
}

const ensureMember = async (prisma, userId, role = 'member') =>
  prisma.organizationMember.upsert({
    create: { organizationId: TENANT.organizationId, role, userId },
    update: { role },
    where: { organizationId_userId: { organizationId: TENANT.organizationId, userId } },
  })

const ensureChannel = async (prisma, { id, label, slug, topic }) =>
  prisma.channel.upsert({
    create: {
      id,
      label,
      organizationId: TENANT.organizationId,
      projectId: TENANT.projectId,
      slug,
      teamId: TENANT.teamId,
      topic,
      type: 'standard',
      visibility: 'public',
    },
    update: { label, topic },
    where: { id },
  })

const ensureThread = async (prisma, { channelId, id, startedByUserId, title }) =>
  prisma.thread.upsert({
    create: { agentId: null, channelId, id, startedByUserId, title },
    update: { title },
    where: { id },
  })

/** Minutes apart, because a feed where everything shares a timestamp reads as fake. */
const postAll = async (prisma, threadId, posts) => {
  await prisma.message.deleteMany({ where: { threadId } })
  const written = []
  for (const [index, post] of posts.entries()) {
    written.push(await prisma.message.create({
      data: {
        agentId: post.agentId ?? null,
        content: post.content,
        createdAt: minutesAgo(posts.length * 7 - index * 7),
        role: post.agentId ? 'assistant' : 'user',
        threadId,
        userId: post.userId ?? null,
      },
    }))
  }
  return written
}

/**
 * The machines the work actually runs on. Three platforms, because the claim
 * the document makes is that the code never leaves the building — it is
 * compiled and tested on hardware the company already owns.
 */
const seedExecutors = async (prisma, ownerUserId, people) => {
  const hosts = [
    {
      id: IDS.macExecutor,
      label: 'kolarova-mbp',
      lastSeenAt: minutesAgo(1),
      ownerUserId: people.petra.id,
      platformFacts: {
        platform: { architecture: 'arm64', os: 'macos', osMajorVersion: 15 },
        sandboxBackend: 'virtualization_framework',
        supervisor: 'desktop',
      },
      profiles: ['workspace_sandbox', 'coding_session'],
      status: 'online',
      statusDetail: null,
    },
    {
      id: IDS.winExecutor,
      label: 'bench-win-02',
      lastSeenAt: minutesAgo(2),
      ownerUserId,
      platformFacts: {
        platform: { architecture: 'x64', os: 'windows', osMajorVersion: 26100 },
        sandboxBackend: 'hyperv',
        supervisor: 'service',
      },
      profiles: ['workspace_sandbox', 'coding_session'],
      status: 'online',
      statusDetail: null,
    },
    {
      id: IDS.linuxExecutor,
      label: 'hil-linux-01',
      lastSeenAt: minutesAgo(4),
      ownerUserId,
      platformFacts: {
        platform: { architecture: 'x64', os: 'linux', osMajorVersion: 6 },
        sandboxBackend: 'firecracker',
        supervisor: 'service',
      },
      profiles: ['workspace_sandbox', 'coding_session'],
      status: 'online',
      statusDetail: null,
    },
  ]
  for (const host of hosts) {
    const data = {
      label: host.label,
      lastSeenAt: host.lastSeenAt,
      machineKeyFingerprint: `digiteq-shots-${host.label}`,
      organizationId: TENANT.organizationId,
      pairingOwnerUserId: host.ownerUserId,
      pairingTeamId: TENANT.teamId,
      platformFacts: host.platformFacts,
      profiles: host.profiles,
      projectId: TENANT.projectId,
      scopeKind: 'project',
      status: host.status,
      statusDetail: host.statusDetail,
    }
    await prisma.executor.upsert({ create: { id: host.id, ...data }, update: data, where: { id: host.id } })
    await prisma.executorProjectAccess.upsert({
      create: { executorId: host.id, projectId: TENANT.projectId },
      update: {},
      where: { executorId_projectId: { executorId: host.id, projectId: TENANT.projectId } },
    })
  }
  return hosts.map(({ id, label }) => ({ id, label }))
}

/**
 * The mailbox scene the document's "attach an agent to a mail thread" paragraph
 * is about: a supplier writes to the specification engineer's own address, and
 * the reply is held for a person because that is the default.
 */
const seedMailbox = async (prisma, ownerUserId) => {
  const mailboxChannel = await ensureChannel(prisma, {
    id: IDS.mailChannel,
    label: 'Eliška — mail',
    slug: 'eliska-mail',
    topic: null,
  })
  const mailbox = await prisma.agentMailbox.upsert({
    create: {
      address: `eliska.rybova@${DOMAIN}`,
      agentId: IDS.eliska,
      channelId: mailboxChannel.id,
      createdByUserId: ownerUserId,
      displayName: 'Eliška Rybová',
      enabled: true,
      id: IDS.mailbox,
      organizationId: TENANT.organizationId,
      sendPolicy: 'approval',
      status: 'active',
      teamId: TENANT.teamId,
    },
    update: { address: `eliska.rybova@${DOMAIN}`, displayName: 'Eliška Rybová', enabled: true },
    where: { id: IDS.mailbox },
  })
  const thread = await ensureThread(prisma, {
    channelId: mailboxChannel.id,
    id: IDS.mailThread,
    startedByUserId: ownerUserId,
    title: 'GMSL2 deserializer errata ER-2214 — lock loss above 95 °C',
  })
  const conversation = await prisma.emailConversation.upsert({
    create: {
      id: IDS.mailConversation,
      lastMessageAt: minutesAgo(26),
      mailboxId: mailbox.id,
      messageCount: 2,
      organizationId: TENANT.organizationId,
      participants: [
        { address: 'm.steinbach@orbisil.example', name: 'Markus Steinbach' },
        { address: `eliska.rybova@${DOMAIN}`, name: 'Eliška Rybová' },
      ],
      subject: 'GMSL2 deserializer errata ER-2214 — lock loss above 95 °C',
      threadId: thread.id,
    },
    update: { lastMessageAt: minutesAgo(26), messageCount: 2 },
    where: { id: IDS.mailConversation },
  })
  await prisma.emailMessage.deleteMany({ where: { conversationId: conversation.id } })
  await prisma.emailMessage.create({
    data: {
      conversationId: conversation.id,
      createdAt: minutesAgo(58),
      direction: 'inbound',
      fromAddress: 'm.steinbach@orbisil.example',
      fromName: 'Markus Steinbach',
      mailboxId: mailbox.id,
      occurredAt: minutesAgo(58),
      organizationId: TENANT.organizationId,
      rfcMessageId: '<er-2214-1@orbisil.example>',
      snippet: 'Errata ER-2214 affects the OS-9296 deserializer in the B2 silicon revision: the link can drop lock above 95 °C junction temperature.',
      subject: 'GMSL2 deserializer errata ER-2214 — lock loss above 95 °C',
      textBody: [
        'Dear Eliška,',
        '',
        'Errata ER-2214 affects the OS-9296 deserializer in the B2 silicon revision: the',
        'link can drop lock above 95 °C junction temperature when the retry counter is',
        'left at its reset default. The workaround is to raise CFG_RETRY to 3 and to',
        're-arm the lock interrupt after every re-training attempt.',
        '',
        'Could you confirm which silicon revision your logger carries, and whether your',
        'bring-up sequence already re-arms the interrupt?',
        '',
        'Best regards,',
        'Markus Steinbach — Orbisil Semiconductor FAE',
      ].join('\n'),
      toAddresses: [`eliska.rybova@${DOMAIN}`],
    },
  })
  await prisma.emailMessage.create({
    data: {
      conversationId: conversation.id,
      createdAt: minutesAgo(26),
      direction: 'outbound',
      fromAddress: `eliska.rybova@${DOMAIN}`,
      fromName: 'Eliška Rybová',
      inReplyTo: '<er-2214-1@orbisil.example>',
      mailboxId: mailbox.id,
      occurredAt: minutesAgo(26),
      organizationId: TENANT.organizationId,
      rfcMessageId: '<er-2214-2@digiteq.example>',
      snippet: 'We carry B2 on both logger variants. Our bring-up does not re-arm the lock interrupt — ticket DL-184 is open against it.',
      subject: 'Re: GMSL2 deserializer errata ER-2214 — lock loss above 95 °C',
      textBody: [
        'Dear Markus,',
        '',
        'Both logger variants carry B2 silicon — confirmed against the AVL list dated',
        '14 October.',
        '',
        'Our bring-up sequence raises CFG_RETRY to 3 but does not re-arm the lock',
        'interrupt after a re-training attempt, so we are exposed to the second half of',
        'the errata. Ticket DL-184 is open against the bring-up code and the interface',
        'specification carries the errata as a requirement source from today.',
        '',
        'One question back: does the re-arm need to follow the lock-detect debounce, or',
        'may it be issued immediately after the re-training write?',
        '',
        'Kind regards,',
        'Eliška Rybová — Requirements & Specification',
      ].join('\n'),
      toAddresses: ['m.steinbach@orbisil.example'],
    },
  })
  return { channelId: mailboxChannel.id, mailboxId: mailbox.id }
}

/** Work that stopped and is waiting for a person to say yes. */
const seedApprovals = async (prisma, channels) => {
  await prisma.approvalRequest.deleteMany({ where: { organizationId: TENANT.organizationId } })
  const pending = [
    {
      action: 'email.send',
      agentId: IDS.eliska,
      channelId: channels.logger,
      context: { recipient: 'm.steinbach@orbisil.example', subject: 'Re: GMSL2 deserializer errata ER-2214' },
      reason: 'The reply names our silicon revision and an open defect, so a person reads it before it leaves the company.',
    },
    {
      action: 'executor.run',
      agentId: IDS.radek,
      channelId: channels.logger,
      context: { host: 'bench-win-02', repository: 'diagnostic-logger', ticket: 'DL-184' },
      reason: 'Starting a coding session on the bench machine against the bootloader branch.',
    },
    {
      action: 'document.publish',
      agentId: IDS.eliska,
      channelId: channels.logger,
      context: { document: 'Diagnostic Logger — interface specification', version: 'rev 12' },
      reason: 'Revision 12 changes two ASIL-B requirements, which the safety reviewer signs off.',
    },
  ]
  for (const [index, request] of pending.entries()) {
    await prisma.approvalRequest.create({
      data: {
        ...request,
        continuationToken: `digiteq-shots-${index}`,
        createdAt: minutesAgo(40 - index * 11),
        expiresAt: minutesAgo(-60 * 24),
        organizationId: TENANT.organizationId,
        projectId: TENANT.projectId,
        requesterId: request.agentId,
        status: 'pending',
        teamId: TENANT.teamId,
      },
    })
  }
}

/** The trail: who did what, to what, and whether it was allowed. */
const seedAudit = async (prisma, ownerUserId, channels) => {
  await prisma.auditLog.deleteMany({
    where: { organizationId: TENANT.organizationId, requestId: { startsWith: 'digiteq-shots' } },
  })
  const events = [
    { action: 'executor.session.start', actorId: IDS.radek, actorType: 'agent', outcome: 'success', reason: 'bench-win-02 — DL-184 bootloader signature check', resourceType: 'executor_session' },
    { action: 'document.publish', actorId: IDS.eliska, actorType: 'agent', outcome: 'success', reason: 'Interface specification rev 12 — errata ER-2214 added as a requirement source', resourceType: 'knowledge_page' },
    { action: 'task.move', actorId: IDS.nina, actorType: 'agent', outcome: 'success', reason: 'DL-179 to In review — HIL regression green on 3 consecutive runs', resourceType: 'task' },
    { action: 'email.send', actorId: IDS.eliska, actorType: 'agent', outcome: 'success', reason: 'Approved by Petra Kolářová', resourceType: 'email_message' },
    { action: 'document.read', actorId: IDS.oskar, actorType: 'agent', outcome: 'denied', reason: 'Not a member of the HIL Bench Automation project', resourceType: 'knowledge_page' },
    { action: 'task.comment', actorId: IDS.radek, actorType: 'agent', outcome: 'success', reason: 'DL-184 — measured 142 ms boot to first CAN frame', resourceType: 'task_comment' },
    { action: 'agent.update', actorId: ownerUserId, actorType: 'user', outcome: 'success', reason: 'Radek Bílý — bench machine access narrowed to the logger repository', resourceType: 'agent' },
  ]
  for (const [index, event] of events.entries()) {
    await prisma.auditLog.create({
      data: {
        ...event,
        channelId: index % 2 === 0 ? channels.logger : channels.bench,
        createdAt: minutesAgo(9 + index * 23),
        organizationId: TENANT.organizationId,
        projectId: TENANT.projectId,
        requestId: `digiteq-shots-${index}`,
        resourceId: null,
        teamId: TENANT.teamId,
      },
    })
  }
}

/** Work that runs with nobody on call. */
const seedTriggers = async (prisma, channels) => {
  await prisma.agentTrigger.deleteMany({ where: { agentId: { in: agentSeed.map((agent) => agent.id) } } })
  const triggers = [
    {
      agentId: IDS.nina,
      config: { cron: '0 2 * * 1-5', timezone: 'Europe/Prague' },
      description: 'Flashes the nightly build onto the HIL bench and runs the diagnostic regression before anyone is in.',
      name: 'Nightly HIL regression',
      nextRunAt: minutesAgo(-520),
      targetChannelId: channels.bench,
      type: 'scheduled',
    },
    {
      agentId: IDS.eliska,
      config: { event: 'task.moved' },
      description: 'Re-reads the interface specification whenever a ticket reaches In review, and says which requirement the change touches.',
      name: 'Ticket reaches review',
      nextRunAt: null,
      targetChannelId: channels.logger,
      type: 'event',
    },
    {
      agentId: IDS.radek,
      config: { cron: '*/30 7-19 * * 1-5', timezone: 'Europe/Prague' },
      description: 'Picks up whatever is in In development on the logger board and works it on the paired bench machine.',
      name: 'Board sweep',
      nextRunAt: minutesAgo(-14),
      targetChannelId: channels.logger,
      type: 'scheduled',
    },
  ]
  for (const trigger of triggers) {
    await prisma.agentTrigger.create({
      data: { ...trigger, enabled: true, lastFiredAt: minutesAgo(61), status: 'active' },
    })
  }
}

const documentSeed = (ownerUserId) => [
  {
    authorId: IDS.eliska,
    authorType: 'agent',
    body: [
      'Revision 12. Written by Eliška Rybová against commit 8f41c20 of the logger firmware and the Orbisil errata sheet dated 17 October. Every requirement below names the source it came from; a requirement with no source is a defect in this document.',
      '',
      'Scope',
      '',
      'Unified Diagnostic Services over CAN FD for the fleet data logger, both variants. Transport is ISO 15765-2 with a 64-byte first frame. Out of scope: the Ethernet diagnostic path, which the gateway owns.',
      '',
      'DL-REQ-014 — Service table (ASIL-B)',
      '',
      'The logger shall answer services 0x10, 0x11, 0x14, 0x19, 0x22, 0x2E, 0x31, 0x34, 0x36, 0x37 and 0x3E. Any other service identifier shall be answered with NRC 0x11. Source: ISO 14229-1:2020 §9, customer diagnostic requirement DQ-7731.',
      '',
      'Rationale for the change in this revision: the hand-rolled tester accepted 0x27 and answered it with a stub, which read as a supported service to the customer tester. Ticket DL-166.',
      '',
      'DL-REQ-021 — Deserializer lock supervision (ASIL-B)',
      '',
      'After any GMSL2 re-training write, the bring-up sequence shall re-arm the lock-detect interrupt before the next frame is accepted. CFG_RETRY shall be 3. Source: Orbisil errata ER-2214, confirmed by the FAE on 17 October for B2 silicon.',
      '',
      'Open: whether the re-arm must follow the lock-detect debounce or may be issued immediately after the re-training write. Asked of the supplier on 17 October; ticket DL-184 is blocked on the answer and the safe implementation (wait for debounce) is in the branch meanwhile.',
      '',
      'DL-REQ-022 — Boot to first frame',
      '',
      'The logger shall answer a tester-present request within 200 ms of power-on. Measured on bench-win-02 against commit 8f41c20: 142 ms, worst of 50 runs. Source: customer requirement DQ-7740.',
      '',
      'DL-REQ-030 — Flash integrity (ASIL-B)',
      '',
      'The bootloader shall verify the signature of a transferred image before erasing the application partition. A failed verification shall leave the application partition intact and answer NRC 0x72. Source: internal safety concept SC-4, hazard H-11.',
      '',
      'Decided in the design review on 16 October (Petra Kolářová, Tomáš Beneš, Lucie Marešová): verification happens in the bootloader rather than in the application, accepting the extra 9 KB of flash, because an application that verifies its own successor cannot protect the case where the application is already corrupt.',
      '',
      'Traceability',
      '',
      'Every requirement above is linked to a ticket on the Diagnostic Logger board and to a case in the HIL regression suite. Three requirements have no test case yet: DL-REQ-021, DL-REQ-030 and DL-REQ-034. Nina Dolejší holds the tickets.',
    ].join('\n'),
    id: IDS.specPage,
    summary: 'UDS over CAN FD for the fleet data logger: the service table, the ASIL-B requirements and what is still open with the supplier.',
    title: 'Diagnostic Logger — interface specification',
  },
  {
    authorId: IDS.radek,
    authorType: 'agent',
    body: [
      'Bring-up notes for the OS-9296 deserializer on the logger carrier board, B2 silicon. Written while working ticket DL-184 on bench-win-02.',
      '',
      'What the sequence does now',
      '',
      'Power rails up, 10 ms settle, I2C probe at 0x48, write CFG_RETRY = 3, enable the lock-detect interrupt, wait for lock, then release the video path. On a cold board this takes 38 ms; on a board that has been running above 90 °C it takes up to 310 ms and sometimes never locks.',
      '',
      'What the errata changes',
      '',
      'The lock-detect interrupt is cleared by the re-training write itself, so the handler never fires for the retry that actually succeeds. The driver then times out on a link that is up. That matches every failure in the thermal chamber log from 15 October: 7 of 40 cycles, all above 95 °C.',
      '',
      'Measurements',
      '',
      'With the re-arm added after the debounce window (2 ms), 40 of 40 thermal cycles locked, worst case 96 ms. With the re-arm issued immediately after the re-training write, 38 of 40 locked — the two failures are the case the supplier has been asked about, so the debounce version is what is in the branch.',
      '',
      'What I did not do',
      '',
      'I have not touched the video path timing, and I have not re-run the EMC pre-scan. Both belong to Tomáš Beneš and the ticket says so.',
    ].join('\n'),
    id: IDS.bringUpPage,
    summary: 'Why the deserializer sometimes never locks above 95 °C, and the measurements behind the fix in DL-184.',
    title: 'GMSL2 bring-up — lock loss above 95 °C',
  },
  {
    authorId: IDS.eliska,
    authorType: 'agent',
    body: [
      'Decisions taken on the Diagnostic Logger, in the order they were taken, with who took them. Written from the design review on 16 October and the standing weekly; the meeting notes themselves are not the record — this is.',
      '',
      '17 October — Debounce before re-arm, pending the supplier',
      '',
      'Decided by Petra Kolářová. The deserializer re-arm waits for the 2 ms lock-detect debounce rather than following the re-training write immediately. Reason: 40 of 40 thermal cycles pass that way and 38 of 40 the other way. To be revisited when Orbisil answers; DL-184 carries the question.',
      '',
      '16 October — Signature verification stays in the bootloader',
      '',
      'Decided by Petra Kolářová, with Tomáš Beneš and Lucie Marešová present. Costs 9 KB of flash. Reason: an application that verifies its own successor cannot cover the case where the application is already corrupt. Written into DL-REQ-030.',
      '',
      '16 October — SD wear levelling: supplier firmware, not ours',
      '',
      'Decided by Lucie Marešová. We take the card vendor\'s wear levelling and record the endurance assumption in the specification rather than writing our own layer. Reason: our own layer is a new ASIL-B work product for a problem the card already solves, and the fleet replaces cards on a service interval anyway. Dissent recorded: Tomáš Beneš expects the assumption to fail on the 2 TB variant and asked for a fleet measurement, which is ticket DL-191.',
      '',
      '9 October — Diagnostic Ethernet stays with the gateway team',
      '',
      'Decided by Lucie Marešová with the gateway lead. The logger does not grow a second diagnostic stack. Reason: two stacks mean two service tables to keep in step with one customer requirement.',
    ].join('\n'),
    id: IDS.decisionPage,
    summary: 'What was decided on the logger, by whom, and why — including the dissent and the ticket it turned into.',
    title: 'Decision log — Diagnostic Logger',
  },
  {
    authorId: IDS.nina,
    authorType: 'agent',
    body: [
      'Week 42. Nightly regression on hil-linux-01, logger firmware, 5 runs Monday to Friday. 214 cases per run.',
      '',
      'Result',
      '',
      'Monday 214 pass. Tuesday 212 pass, 2 fail. Wednesday 214 pass. Thursday 213 pass, 1 fail. Friday 214 pass.',
      '',
      'The two Tuesday failures',
      '',
      'DIAG-0x19-07 and DIAG-0x19-11, both reading the DTC snapshot after a power cycle. Both failed on the first run after the DBC bump to v4.2 and passed on a re-run with no code change, so they are flakes of the test, not of the firmware: the fixture reads the snapshot before the logger has finished re-populating it. Ticket DL-188 is open against the fixture, not against the firmware.',
      '',
      'The Thursday failure',
      '',
      'DIAG-0x34-03, transfer-data with a 64-byte first frame. Reproduced 3 times out of 3 on Thursday\'s build and not at all on Wednesday\'s, so this one is real. Bisected to the flow-control rework in 2d9ab41. Ticket DL-190, raised and assigned.',
      '',
      'What this run does not cover',
      '',
      'Nothing above 85 °C — the thermal chamber was on the camera project all week. The errata case from DL-184 is therefore untested in this report.',
    ].join('\n'),
    id: IDS.testReportPage,
    summary: 'Week 42 nightly HIL regression: one real failure, two test flakes, and the thermal cases nobody could run.',
    title: 'Test report — nightly HIL regression, week 42',
  },
]

/**
 * The project's own documents. A space scoped to the project, so the Docs tab
 * of the project shows them — which is where the document's "the documents are
 * in the project" claim is checked.
 */
const seedDocuments = async (prisma, ownerUserId) => {
  // The project's own shared space, the one the Docs tab opens on: identified
  // by `metadata.projectDocuments`, exactly as `ensureProjectDocumentsSpace`
  // does. Matching on the name would file these pages in a look-alike space
  // beside the real one, which is the duplication that rule zero is about.
  const existing = await prisma.knowledgeSpace.findFirst({
    where: {
      deletedAt: null,
      metadata: { path: ['projectDocuments'], equals: true },
      organizationId: TENANT.organizationId,
      projectId: TENANT.projectId,
      visibility: 'project',
    },
  })
  const space = existing ?? await prisma.knowledgeSpace.create({
    data: {
      createdBy: ownerUserId,
      metadata: { projectDocuments: true },
      name: 'Project Documents',
      organizationId: TENANT.organizationId,
      projectId: TENANT.projectId,
      teamId: TENANT.teamId,
      visibility: 'project',
    },
  })
  const written = []
  for (const doc of documentSeed(ownerUserId)) {
    const page = await prisma.knowledgePage.upsert({
      create: {
        createdBy: doc.authorId,
        id: doc.id,
        kind: 'document',
        organizationId: TENANT.organizationId,
        projectId: TENANT.projectId,
        spaceId: space.id,
        status: 'published',
        summary: doc.summary,
        teamId: TENANT.teamId,
        title: doc.title,
      },
      update: { status: 'published', summary: doc.summary, title: doc.title },
      where: { id: doc.id },
    })
    const version = await prisma.knowledgePageVersion.create({
      data: {
        authorId: doc.authorId,
        authorType: doc.authorType,
        body: doc.body,
        pageId: page.id,
        versionNumber: page.revision + 1,
      },
    })
    await prisma.knowledgePage.update({
      data: { publishedVersionId: version.id, revision: version.versionNumber },
      where: { id: page.id },
    })
    written.push({ id: page.id, title: page.title })
  }
  return { pages: written, spaceId: space.id }
}

export const seedDigiteqOrganisation = async (databaseUrl, ownerUserId) => {
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } })
  try {
    await prisma.organization.update({
      data: { name: 'Digiteq Automotive' },
      where: { id: TENANT.organizationId },
    })

    const people = {}
    for (const person of peopleSeed) {
      const user = await ensureUser(prisma, person)
      await ensureMember(prisma, user.id, person.key === 'lucie' ? 'admin' : 'member')
      people[person.key] = user
    }

    // Written straight to the table rather than through `POST /api/agents`,
    // which generates an avatar through a model key a local capture run has no
    // business holding.
    for (const agent of agentSeed) {
      const data = {
        agentKind: 'shared',
        avatarBackgroundColor: agent.avatarBackgroundColor,
        name: agent.name,
        organizationId: TENANT.organizationId,
        ownerUserId,
        projectId: TENANT.projectId,
        role: agent.role,
        model: agent.model,
        provider: 'deepseek',
        status: 'idle',
        systemPrompt: agent.systemPrompt,
        teamId: TENANT.teamId,
        visibility: 'team',
      }
      await prisma.agent.upsert({ create: { id: agent.id, ...data }, update: data, where: { id: agent.id } })
    }
    // Each agent answers to a named person, which is what the roster shows.
    await prisma.agent.update({ data: { ownerUserId: people.petra.id }, where: { id: IDS.radek } })
    await prisma.agent.update({ data: { ownerUserId: people.tomas.id }, where: { id: IDS.nina } })
    await prisma.agent.update({ data: { ownerUserId: people.lucie.id }, where: { id: IDS.oskar } })

    // The project's people. Without them the project reads as one person's,
    // and "only the people with access to the project" has nothing to show.
    for (const [key, user] of Object.entries(people)) {
      await prisma.projectMember.upsert({
        create: { projectId: TENANT.projectId, role: key === 'lucie' ? 'owner' : 'member', userId: user.id },
        update: {},
        where: { projectId_userId: { projectId: TENANT.projectId, userId: user.id } },
      })
    }
    await prisma.projectMember.upsert({
      create: { projectId: TENANT.projectId, role: 'owner', userId: ownerUserId },
      update: {},
      where: { projectId_userId: { projectId: TENANT.projectId, userId: ownerUserId } },
    })

    const logger = await ensureChannel(prisma, {
      id: IDS.loggerChannel,
      label: 'Diagnostic Logger',
      slug: 'diagnostic-logger',
      topic: 'UDS over CAN FD, bootloader and bring-up. People and agents in one room.',
    })
    const bench = await ensureChannel(prisma, {
      id: IDS.benchChannel,
      label: 'HIL bench',
      slug: 'hil-bench',
      topic: 'The nightly regression and whatever it finds.',
    })

    for (const channel of [logger, bench]) {
      for (const userId of [ownerUserId, people.petra.id, people.tomas.id, people.lucie.id]) {
        await prisma.channelMember.upsert({
          create: { channelId: channel.id, role: userId === ownerUserId ? 'owner' : 'member', userId },
          update: {},
          where: { channelId_userId: { channelId: channel.id, userId } },
        })
      }
    }
    const bindings = [
      { agentId: IDS.eliska, channelId: logger.id },
      { agentId: IDS.radek, channelId: logger.id },
      { agentId: IDS.oskar, channelId: logger.id },
      { agentId: IDS.nina, channelId: bench.id },
      { agentId: IDS.radek, channelId: bench.id },
    ]
    await prisma.agentBinding.deleteMany({ where: { channelId: { in: [logger.id, bench.id] } } })
    for (const binding of bindings) await prisma.agentBinding.create({ data: binding })

    const loggerThread = await ensureThread(prisma, {
      channelId: logger.id,
      id: IDS.loggerThread,
      startedByUserId: ownerUserId,
      title: null,
    })
    const benchThread = await ensureThread(prisma, {
      channelId: bench.id,
      id: IDS.benchThread,
      startedByUserId: ownerUserId,
      title: null,
    })

    // One room, three agents and three people: a technical question, a
    // supplier errata, a handoff, a ticket and a specification change — the
    // whole of what the document means by "the work happens in the thread".
    await postAll(prisma, loggerThread.id, [
      {
        content: 'The thermal chamber log from Wednesday has 7 cycles out of 40 where the deserializer never locks, all above 95 °C. @Radek can you find out whether that is our bring-up or the part?',
        userId: people.petra.id,
      },
      {
        agentId: IDS.radek,
        content: 'It is our bring-up, and the part is why. The re-training write clears the lock-detect interrupt, so the handler never fires for the retry that actually succeeds and the driver times out on a link that is already up. Every one of the 7 failures matches that pattern. @Oskar can you check whether Orbisil have published anything on it before I change the sequence?',
      },
      {
        agentId: IDS.oskar,
        content: 'They have: errata ER-2214, B2 silicon, dated last month. It says exactly that, and it prescribes CFG_RETRY = 3 plus a re-arm of the lock interrupt after every re-training attempt. We already set CFG_RETRY = 3, so we have half of it. The errata does not say whether the re-arm has to wait for the lock-detect debounce — worth asking, because it changes the worst-case bring-up time.',
      },
      {
        agentId: IDS.radek,
        content: 'Measured both on bench-win-02. With the re-arm after the 2 ms debounce: 40 of 40 cycles lock, worst case 96 ms. Issued immediately: 38 of 40. The debounce version is in the branch and DL-184 holds the open question for the supplier.',
      },
      {
        content: 'Take the debounce version. @Eliška put it in the specification as a requirement and say the question is open with Orbisil.',
        userId: people.petra.id,
      },
      {
        agentId: IDS.eliska,
        content: 'Done — DL-REQ-021 in revision 12, with ER-2214 as its source and the open question written under it. I also added the decision to the decision log under your name, Petra, and dated it today. Revision 12 touches two ASIL-B requirements so it is waiting for a safety reviewer to release it; nothing goes to the customer until then.',
      },
      {
        content: 'Good. Tomáš, the thermal case is still untested in week 42 because the chamber was on the camera project — can you get a slot Monday?',
        userId: people.lucie.id,
      },
    ])

    await postAll(prisma, benchThread.id, [
      {
        agentId: IDS.nina,
        content: 'Week 42 regression finished. 214 cases a night, Monday to Friday. One real failure and two flakes of the test rather than of the firmware.',
      },
      {
        agentId: IDS.nina,
        content: 'The real one is DIAG-0x34-03, transfer-data with a 64-byte first frame, 3 of 3 on Thursday\'s build and 0 of 3 on Wednesday\'s. Bisected to the flow-control rework in 2d9ab41. Raised as DL-190 and assigned to @Radek. The two Tuesday failures are the fixture reading the DTC snapshot before the logger has re-populated it — DL-188, against the fixture.',
      },
      {
        content: 'Thanks. Does DL-190 block the customer drop on Friday?',
        userId: people.tomas.id,
      },
      {
        agentId: IDS.nina,
        content: 'It does, if the drop includes flashing over CAN — 0x34 is the transfer service. The build from Wednesday is clean on all 214 and would ship. I have put both options on DL-190 rather than choosing: reverting the flow-control rework costs the 18% throughput it bought.',
      },
      {
        agentId: IDS.radek,
        content: 'Looking at it now. The rework sends the flow-control frame before the separation time has elapsed when the first frame is the full 64 bytes — one off-by-one on the block counter, not the design. I would rather fix it than revert it; I will have the measurement back before the end of the day.',
      },
    ])

    const channels = { bench: bench.id, logger: logger.id }
    const mailbox = await seedMailbox(prisma, ownerUserId)
    await seedApprovals(prisma, channels)
    await seedAudit(prisma, ownerUserId, channels)
    await seedTriggers(prisma, channels)
    const documents = await seedDocuments(prisma, ownerUserId)
    const executors = await seedExecutors(prisma, ownerUserId, people)

    return {
      agents: agentSeed.map(({ id, name, role }) => ({ id, name, role })),
      channels,
      documents,
      executors,
      mailbox,
      people,
      threads: { bench: benchThread.id, logger: loggerThread.id },
    }
  } finally {
    await prisma.$disconnect()
  }
}

/**
 * Agent-authored ticket comments. Written as the row the agent's own
 * `ticket_comment` builtin writes — `authorAgentId`, no `authorUserId` — so the
 * ticket's history shows who actually said each thing. The REST route cannot
 * do this: it authors as the caller, and the caller here is a person.
 */
export const seedTicketComments = async (databaseUrl, taskId, comments = []) => {
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } })
  const authors = {
    eliska: IDS.eliska,
    nina: IDS.nina,
    oskar: IDS.oskar,
    radek: IDS.radek,
  }
  try {
    await prisma.taskComment.deleteMany({ where: { taskId } })
    for (const [index, comment] of comments.entries()) {
      await prisma.taskComment.create({
        data: {
          authorAgentId: authors[comment.agent] ?? null,
          body: comment.content,
          createdAt: minutesAgo(comments.length * 19 - index * 19),
          organizationId: TENANT.organizationId,
          taskId,
        },
      })
    }
  } finally {
    await prisma.$disconnect()
  }
}

/**
 * Write the heartbeat the three hosts' daemons would be writing. The server
 * expires an `online` executor whose `lastSeenAt` is more than sixty seconds
 * old (`EXECUTOR_HEARTBEAT_FRESHNESS_MS`), and a capture run takes longer than
 * that, so the Computers shot refreshes them immediately before it is taken
 * rather than photographing three machines the fixture has let go stale.
 */
export const touchExecutors = async (databaseUrl) => {
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } })
  try {
    await prisma.executor.updateMany({
      data: { lastSeenAt: new Date(), status: 'online', statusDetail: null },
      where: { id: { in: [IDS.macExecutor, IDS.winExecutor, IDS.linuxExecutor] } },
    })
  } finally {
    await prisma.$disconnect()
  }
}
