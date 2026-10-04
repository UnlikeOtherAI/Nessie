import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'

import { createBrowserbaseClient } from '../src/browserbase-client.js'
import { connectCdp, type TargetAwareCdpClient } from '../src/cdp-client.js'

const enabled = process.env.NESSIE_BROWSERBASE_PROVIDER_PROOF === '1'
const providerTimeoutMs = 270_000
const sessionTimeoutSeconds = 120
const wait = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds))

const evaluate = async (client: TargetAwareCdpClient, expression: string, sessionId: string) => {
  const response = await client.call(
    'Runtime.evaluate',
    { expression, returnByValue: true, awaitPromise: true },
    { sessionId },
  )
  const value = (response.result as Record<string, unknown> | undefined)?.value
  return typeof value === 'string' ? value : ''
}

const waitFor = async <T>(read: () => Promise<T>, accept: (value: T) => boolean): Promise<T> => {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const value = await read()
    if (accept(value)) return value
    await wait(250)
  }
  throw new Error('Timed out waiting for the controlled Browserbase page state.')
}

const closeSession = async (
  client: ReturnType<typeof createBrowserbaseClient>,
  cdp: TargetAwareCdpClient | null,
  sessionId: string,
): Promise<void> => {
  cdp?.close()
  await client.endSession(sessionId)
}

test('Browserbase shares synthetic login state across target groups and restores it after a session closes', {
  skip: !enabled,
  timeout: providerTimeoutMs,
}, async (t) => {
  const apiKey = process.env.BROWSERBASE_API_KEY
  assert.ok(apiKey, 'Set BROWSERBASE_API_KEY in the protected test environment for provider proof.')
  const provider = createBrowserbaseClient({
    apiKey,
    projectId: process.env.BROWSERBASE_PROJECT_ID,
  })
  const context = await provider.createContext()
  let sessionId: string | null = null
  let cdp: TargetAwareCdpClient | null = null
  let reopenedSessionId: string | null = null
  let reopenedCdp: TargetAwareCdpClient | null = null
  const marker = `nessie-provider-proof-${randomBytes(12).toString('hex')}`
  const cookieName = 'nessie_provider_proof'
  const savedTabUrls: string[] = []
  const completedStages: string[] = []
  let stage = 'creating the first provider session'
  let proofFailure: Error | null = null

  try {
    const session = await provider.createSession({
      timeoutSeconds: sessionTimeoutSeconds,
      contextId: context.id,
      persistContext: true,
      viewport: { width: 1280, height: 900 },
    })
    sessionId = session.id
    cdp = await connectCdp(session.connectUrl, { callTimeoutMs: 20_000 })

    const initialPage = (await cdp.targets()).find((target) => target.type === 'page')
    assert.ok(initialPage, 'The provider must start a browser with one page target.')
    stage = 'creating and attaching two page targets'
    const createdGroups = await Promise.all([
      cdp.call('Target.createTarget', { url: 'about:blank' }, { sessionId: null }),
      cdp.call('Target.createTarget', { url: 'about:blank' }, { sessionId: null }),
    ])
    const groupA = createdGroups[0]?.targetId
    const groupB = createdGroups[1]?.targetId
    assert.equal(typeof groupA, 'string')
    assert.equal(typeof groupB, 'string')
    const groupASession = await cdp.attachToTarget(groupA as string)
    const groupBSession = await cdp.attachToTarget(groupB as string)
    await Promise.all([
      cdp.call('Network.enable', {}, { sessionId: groupASession }),
      cdp.call('Network.enable', {}, { sessionId: groupBSession }),
      cdp.call('Runtime.enable', {}, { sessionId: groupASession }),
      cdp.call('Runtime.enable', {}, { sessionId: groupBSession }),
    ])

    stage = 'sharing the synthetic cookie between target groups'
    await cdp.call('Network.setCookie', {
      name: cookieName,
      value: marker,
      url: 'https://example.com/',
      sameSite: 'Lax',
      secure: true,
    }, { sessionId: groupASession })
    const pageAUrl = 'https://example.com/?nessie_group=a'
    const pageBUrl = 'https://example.com/?nessie_group=b'
    savedTabUrls.push(pageAUrl, pageBUrl)
    await Promise.all([
      cdp.call('Page.navigate', { url: pageAUrl }, { sessionId: groupASession }),
      cdp.call('Page.navigate', { url: pageBUrl }, { sessionId: groupBSession }),
    ])
    const groupBCookie = await waitFor(
      () => evaluate(cdp as TargetAwareCdpClient, 'document.cookie', groupBSession),
      (value) => value.includes(cookieName),
    )
    assert.ok(groupBCookie.includes(`${cookieName}=${marker}`))
    completedStages.push('two target groups shared the synthetic login cookie')

    stage = 'routing page and frame commands to the two target groups'
    const groupAHtml = encodeURIComponent('<!doctype html><title>group-a</title><iframe srcdoc="<title>frame-a</title>"></iframe>')
    const groupBHtml = encodeURIComponent('<!doctype html><title>group-b</title><iframe srcdoc="<title>frame-b</title>"></iframe>')
    const groupADataUrl = `data:text/html,${groupAHtml}`
    const groupBDataUrl = `data:text/html,${groupBHtml}`
    await Promise.all([
      cdp.call('Page.navigate', { url: groupADataUrl }, { sessionId: groupASession }),
      cdp.call('Page.navigate', { url: groupBDataUrl }, { sessionId: groupBSession }),
    ])
    const titles = await Promise.all([
      waitFor(() => evaluate(cdp as TargetAwareCdpClient, 'document.title', groupASession), (value) => value === 'group-a'),
      waitFor(() => evaluate(cdp as TargetAwareCdpClient, 'document.title', groupBSession), (value) => value === 'group-b'),
    ])
    assert.deepEqual(titles, ['group-a', 'group-b'])
    const childFrameTitles = await Promise.all([
      evaluate(cdp, 'document.querySelector("iframe")?.contentDocument?.title ?? ""', groupASession),
      evaluate(cdp, 'document.querySelector("iframe")?.contentDocument?.title ?? ""', groupBSession),
    ])
    assert.deepEqual(childFrameTitles, ['frame-a', 'frame-b'])
    const frames = await Promise.all([
      cdp.call('Page.getFrameTree', {}, { sessionId: groupASession }),
      cdp.call('Page.getFrameTree', {}, { sessionId: groupBSession }),
    ])
    const groupAFrameTree = frames[0]?.frameTree as Record<string, unknown> | undefined
    const groupBFrameTree = frames[1]?.frameTree as Record<string, unknown> | undefined
    const groupAChildren = Array.isArray(groupAFrameTree?.childFrames)
      ? groupAFrameTree.childFrames as Array<Record<string, unknown>>
      : []
    const groupBChildren = Array.isArray(groupBFrameTree?.childFrames)
      ? groupBFrameTree.childFrames as Array<Record<string, unknown>>
      : []
    const groupAChildId = (groupAChildren?.[0]?.frame as Record<string, unknown> | undefined)?.id
    const groupBChildId = (groupBChildren?.[0]?.frame as Record<string, unknown> | undefined)?.id
    assert.equal(typeof groupAChildId, 'string')
    assert.equal(typeof groupBChildId, 'string')
    assert.notEqual(groupAChildId, groupBChildId)
    completedStages.push('page commands and distinct child frames stayed target-scoped')

    stage = 'discovering a popup and its opener'
    const targetEvents: Array<{ targetId: string; openerId?: string }> = []
    const stopListening = cdp.onTargetEvent((event) => {
      if (event.type === 'created' || event.type === 'changed') targetEvents.push(event.target)
    })
    stage = 'enabling target discovery for popup events'
    await cdp.call('Target.setDiscoverTargets', { discover: true }, { sessionId: null })
    const targetsBeforePopup = await cdp.targets()
    stage = 'opening a popup from target group A'
    await cdp.call('Runtime.evaluate', {
      expression: "void window.open('about:blank', '_blank')",
      returnByValue: true,
      userGesture: true,
    }, { sessionId: groupASession })
    stage = 'resolving popup target opener identity'
    let popup: Awaited<ReturnType<typeof cdp.targets>>[number] | undefined
    try {
      popup = await waitFor(async () => {
        const targets = await cdp?.targets() ?? []
        return targets.find((target) => target.type === 'page' && target.openerId === groupA)
      }, (target) => Boolean(target))
    } catch {
      const targetsAfterPopup = await cdp.targets()
      const newPages = targetsAfterPopup.filter((target) =>
        target.type === 'page' && !targetsBeforePopup.some((before) => before.targetId === target.targetId),
      )
      const withOpener = newPages.filter((target) => Boolean(target.openerId)).length
      const observedEvents = targetEvents.filter((event) =>
        !targetsBeforePopup.some((before) => before.targetId === event.targetId),
      ).length
      throw new Error(`Popup observations: ${newPages.length} new page targets, ${withOpener} with opener identity, `
        + `${observedEvents} target-created events.`)
    }
    assert.ok(popup?.targetId)
    try {
      await waitFor(
        async () => targetEvents.find((event) => event.targetId === popup?.targetId && event.openerId === groupA),
        (event) => Boolean(event),
      )
    } catch {
      const eventsForPopup = targetEvents.filter((event) => event.targetId === popup?.targetId).length
      const eventsWithOpener = targetEvents.filter((event) => Boolean(event.openerId)).length
      throw new Error(
        `Popup event lineage observations: ${eventsForPopup} events for popup, `
        + `${eventsWithOpener} events with opener identity; target inventory had opener identity.`,
      )
    }
    stopListening()
    completedStages.push('popup target and event retained the exact opener lineage')

    stage = 'closing the first session and confirming persistent login state'
    await closeSession(provider, cdp, sessionId)
    cdp = null
    sessionId = null
    await wait(2_000)

    const reopened = await provider.createSession({
      timeoutSeconds: sessionTimeoutSeconds,
      contextId: context.id,
      persistContext: true,
      viewport: { width: 1280, height: 900 },
    })
    reopenedSessionId = reopened.id
    reopenedCdp = await connectCdp(reopened.connectUrl, { callTimeoutMs: 20_000 })
    const restoreTargets = await Promise.all(savedTabUrls.map((url) =>
      reopenedCdp?.call('Target.createTarget', { url }, { sessionId: null }),
    ))
    const restoredSessions = await Promise.all(restoreTargets.map((target) => {
      assert.equal(typeof target?.targetId, 'string')
      return reopenedCdp?.attachToTarget(target?.targetId as string)
    }))
    const restoredCookie = await waitFor(
      () => evaluate(reopenedCdp as TargetAwareCdpClient, 'document.cookie', restoredSessions[0] as string),
      (value) => value.includes(cookieName),
    )
    assert.ok(restoredCookie.includes(`${cookieName}=${marker}`))
    stage = 'checking recreated tab targets after reopening'
    const restoredTargets = await reopenedCdp.targets()
    assert.equal(restoreTargets.length, 2)
    assert.ok(restoreTargets.every((target) =>
      restoredTargets.some((row) => row.targetId === target?.targetId && savedTabUrls.includes(row.url)),
    ))
    completedStages.push('a new session restored the cookie and recreated both saved tab URLs')
  } catch (error) {
    const isPopupDiagnostic = error instanceof Error
      && (error.message.startsWith('Popup observations: ')
        || error.message.startsWith('Popup event lineage observations: '))
    const detail = isPopupDiagnostic && error instanceof Error
      ? ` ${error.message}`
      : ''
    const safeError = error && typeof error === 'object'
      ? error as { code?: unknown; status?: unknown }
      : null
    const code = typeof safeError?.code === 'string' ? ` Provider code: ${safeError.code}.` : ''
    const status = typeof safeError?.status === 'number' ? ` HTTP status: ${safeError.status}.` : ''
    proofFailure = new Error(`Provider proof failed during ${stage}.${detail}${code}${status}`)
  }

  t.diagnostic(JSON.stringify({
    proofAssertions: proofFailure ? 'incomplete' : 'passed',
    completedStages,
  }))

  const cleanupFailures: Error[] = []
  if (sessionId) {
    try {
      await closeSession(provider, cdp, sessionId)
    } catch {
      cleanupFailures.push(new Error('The first temporary Browserbase session could not be confirmed closed.'))
    }
  }
  if (reopenedSessionId) {
    try {
      await closeSession(provider, reopenedCdp, reopenedSessionId)
    } catch {
      cleanupFailures.push(new Error('The reopened temporary Browserbase session could not be confirmed closed.'))
    }
  }
  try {
    await provider.deleteContext(context.id)
  } catch {
    cleanupFailures.push(new Error(
      `Temporary Browserbase Context cleanup failed; remove Context ${context.id} from the test account.`,
    ))
  }
  if (proofFailure || cleanupFailures.length > 0) {
    throw new AggregateError(
      [...(proofFailure ? [proofFailure] : []), ...cleanupFailures],
      'Browserbase provider proof failed or did not complete cleanup.',
    )
  }
})

/*
 * Step 4's provider questions (docs/testing/personal-browser-provider-proof.md
 * says what each answer decides). Each case runs one experiment on a session
 * of its own and passes when the experiment completes and the session is
 * confirmed closed; its *answer* is the `answers` diagnostic, which may be
 * "no". Read the answer, not the pass. Skipped without the proof flag, exactly
 * like the case above.
 */

type ProviderClient = ReturnType<typeof createBrowserbaseClient>
type Answers = Record<string, boolean | number | string | null>

const providerFor = (): ProviderClient => {
  const apiKey = process.env.BROWSERBASE_API_KEY
  assert.ok(apiKey, 'Set BROWSERBASE_API_KEY in the protected test environment for provider proof.')
  return createBrowserbaseClient({ apiKey, projectId: process.env.BROWSERBASE_PROJECT_ID })
}

const page = (title: string, body = ''): string =>
  `data:text/html,${encodeURIComponent(`<!doctype html><title>${title}</title><body style="margin:0">${body}</body>`)}`

/** A tab of its own on this connection, navigated to a page with this title. */
const openTab = async (
  cdp: TargetAwareCdpClient,
  title: string,
  body = '',
  options: { newWindow?: boolean } = {},
): Promise<{ session: string; targetId: string }> => {
  const created = await cdp.call('Target.createTarget', {
    url: 'about:blank', ...(options.newWindow ? { newWindow: true } : {}),
  }, { sessionId: null })
  const targetId = created.targetId
  assert.equal(typeof targetId, 'string')
  const session = await cdp.attachToTarget(targetId as string)
  await cdp.call('Runtime.enable', {}, { sessionId: session })
  await cdp.call('Page.navigate', { url: page(title, body) }, { sessionId: session })
  await waitFor(() => evaluate(cdp, 'document.title', session), (value) => value === title)
  return { session, targetId: targetId as string }
}

/** Whether a page is painting: a background tab gets no animation frames. */
const paints = async (cdp: TargetAwareCdpClient, session: string): Promise<boolean> =>
  (await evaluate(
    cdp,
    'new Promise((done) => { requestAnimationFrame(() => done("frame")); setTimeout(() => done("none"), 1500) })',
    session,
  )) === 'frame'

const screenshotBytes = async (
  cdp: TargetAwareCdpClient,
  session: string,
  params: Record<string, unknown> = {},
): Promise<number | null> => {
  try {
    const shot = await Promise.race([
      cdp.call('Page.captureScreenshot', { format: 'png', ...params }, { sessionId: session }),
      wait(15_000).then(() => null),
    ])
    return shot && typeof shot.data === 'string' ? Buffer.from(shot.data, 'base64').byteLength : null
  } catch {
    return null
  }
}

const click = async (cdp: TargetAwareCdpClient, session: string): Promise<void> => {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp.call('Input.dispatchMouseEvent', {
      type, x: 100, y: 75, button: 'left', clickCount: 1,
    }, { sessionId: session })
  }
}

type SecondConnection = {
  connect: (connectUrl: string) => Promise<unknown>
  drive: (html: string) => Promise<unknown>
  evaluate: (expression: string) => Promise<string>
  close: () => Promise<void>
}

/** A second connection in a process of its own (`provider-proof-child.ts`). */
const forkConnection = async (): Promise<SecondConnection> => {
  const { fork } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const child = fork(fileURLToPath(new URL('./provider-proof-child.ts', import.meta.url)), [], {
    execArgv: ['--import', 'tsx'],
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  const ask = (command: Record<string, unknown>, expect: string): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`second connection: no ${expect}`)), 45_000)
      const onMessage = (message: Record<string, unknown>): void => {
        if (message.type !== expect && message.type !== 'error') return
        clearTimeout(timer)
        child.off('message', onMessage)
        if (message.type === 'error') reject(new Error(`second connection failed (${String(message.name)})`))
        else resolve(message)
      }
      child.on('message', onMessage)
      child.send(command)
    })
  return {
    connect: (connectUrl) => ask({ type: 'connect', connectUrl }, 'connected'),
    drive: (html) => ask({ type: 'drive', html }, 'driving'),
    evaluate: async (expression) => String((await ask({ type: 'evaluate', expression }, 'value')).value),
    close: async () => {
      await ask({ type: 'close' }, 'closed').catch(() => undefined)
      child.kill()
    },
  }
}

/** Whether a fresh connection still reaches the session: false once it has ended. */
const stillRunning = async (connectUrl: string): Promise<boolean> => {
  try {
    const probe = await connectCdp(connectUrl, { callTimeoutMs: 10_000 })
    try {
      await probe.targets()
      return true
    } finally {
      probe.close()
    }
  } catch {
    return false
  }
}

const providerCase = (
  name: string,
  run: (input: { provider: ProviderClient; answers: Answers; track: (id: string) => void }) => Promise<void>,
): void => {
  test(name, { skip: !enabled, timeout: providerTimeoutMs }, async (t) => {
    const provider = providerFor()
    const answers: Answers = {}
    const sessions: string[] = []
    let failure: Error | null = null
    try {
      await run({ provider, answers, track: (id) => sessions.push(id) })
    } catch (error) {
      const safe = error && typeof error === 'object' ? error as { code?: unknown; status?: unknown } : null
      failure = new Error(`Provider case did not complete: ${error instanceof Error ? error.name : 'Error'}`
        + `${typeof safe?.code === 'string' ? ` (${safe.code})` : ''}`
        + `${typeof safe?.status === 'number' ? ` HTTP ${safe.status}` : ''}.`)
    }
    t.diagnostic(JSON.stringify({ answers }))
    const cleanup: Error[] = []
    for (const id of sessions) {
      try {
        await provider.endSession(id)
      } catch {
        cleanup.push(new Error('A temporary Browserbase session could not be confirmed closed.'))
      }
    }
    if (failure || cleanup.length > 0) {
      throw new AggregateError([...(failure ? [failure] : []), ...cleanup], 'Provider case failed or left a session.')
    }
  })
}

providerCase('step 4: two connections in separate processes drive different tabs of one session at once', async ({
  provider, answers, track,
}) => {
  const session = await provider.createSession({ timeoutSeconds: sessionTimeoutSeconds })
  track(session.id)
  const parent = await connectCdp(session.connectUrl, { callTimeoutMs: 20_000 })
  const second = await forkConnection()
  try {
    await second.connect(session.connectUrl)
    const [mine] = await Promise.all([
      openTab(parent, 'owner-a'),
      second.drive('<!doctype html><title>owner-b</title>'),
    ])
    const [titleA, titleB] = await Promise.all([
      evaluate(parent, 'document.title', mine.session),
      waitFor(() => second.evaluate('document.title'), (value) => value === 'owner-b'),
    ])
    answers.bothConnectionsDrove = titleA === 'owner-a' && titleB === 'owner-b'
    answers.pageTargetsSeenByFirst = (await parent.targets()).filter((target) => target.type === 'page').length
    answers.sessionRunningAfterBoth = await stillRunning(session.connectUrl)
  } finally {
    await second.close()
    parent.close()
  }
})

providerCase('step 4: a keepAlive=false session outlives its opener while another connection stays', async ({
  provider, answers, track,
}) => {
  const session = await provider.createSession({ timeoutSeconds: sessionTimeoutSeconds })
  track(session.id)
  const opener = await connectCdp(session.connectUrl, { callTimeoutMs: 20_000 })
  const second = await forkConnection()
  try {
    await second.connect(session.connectUrl)
    await second.drive('<!doctype html><title>joiner</title>')
    await waitFor(() => second.evaluate('document.title'), (value) => value === 'joiner')
    opener.close()
    await wait(10_000)
    answers.joinerStillDrivesAfterOpenerLeft = (await second.evaluate('document.title').catch(() => '')) === 'joiner'
  } finally {
    await second.close()
  }
  await wait(10_000)
  answers.sessionEndedAfterLastConnectionLeft = !(await stillRunning(session.connectUrl))
})

providerCase('step 4: a background tab paints and takes screenshots; a tab in its own window does', async ({
  provider, answers, track,
}) => {
  const session = await provider.createSession({
    timeoutSeconds: sessionTimeoutSeconds, viewport: { width: 1280, height: 900 },
  })
  track(session.id)
  const cdp = await connectCdp(session.connectUrl, { callTimeoutMs: 20_000 })
  try {
    const block = (colour: string): string => `<div style="width:100vw;height:100vh;background:${colour}"></div>`
    const front = await openTab(cdp, 'front', block('#c00'))
    const back = await openTab(cdp, 'back', block('#00c'))
    await cdp.call('Target.activateTarget', { targetId: front.targetId }, { sessionId: null })
    await wait(1_000)
    answers.frontVisibility = await evaluate(cdp, 'document.visibilityState', front.session)
    answers.backVisibility = await evaluate(cdp, 'document.visibilityState', back.session)
    answers.frontPaints = await paints(cdp, front.session)
    answers.backPaints = await paints(cdp, back.session)
    answers.frontScreenshotBytes = await screenshotBytes(cdp, front.session)
    answers.backScreenshotBytes = await screenshotBytes(cdp, back.session)
    answers.backScreenshotFromRendererBytes = await screenshotBytes(cdp, back.session, { fromSurface: false })
    const own = await openTab(cdp, 'own-window', block('#0a0'), { newWindow: true })
    await wait(1_000)
    answers.ownWindowVisibility = await evaluate(cdp, 'document.visibilityState', own.session)
    answers.ownWindowPaints = await paints(cdp, own.session)
    answers.frontPaintsBesideOwnWindow = await paints(cdp, front.session)
    answers.ownWindowScreenshotBytes = await screenshotBytes(cdp, own.session)
  } finally {
    cdp.close()
  }
})

providerCase('step 4: typing and clicking reach a background tab', async ({ provider, answers, track }) => {
  const session = await provider.createSession({
    timeoutSeconds: sessionTimeoutSeconds, viewport: { width: 1280, height: 900 },
  })
  track(session.id)
  const cdp = await connectCdp(session.connectUrl, { callTimeoutMs: 20_000 })
  try {
    const form = '<input id="field" style="position:fixed;left:0;top:200px;width:300px">'
      + '<button style="position:fixed;left:0;top:0;width:300px;height:150px"'
      + ' onclick="window.clicks = (window.clicks || 0) + 1">press</button>'
    const front = await openTab(cdp, 'front')
    const tryInput = async (label: string, tab: { session: string }): Promise<void> => {
      await evaluate(cdp, 'document.getElementById("field").focus(), ""', tab.session)
      await cdp.call('Input.insertText', { text: 'typed' }, { sessionId: tab.session })
      await click(cdp, tab.session)
      await wait(500)
      const typed = await evaluate(cdp, 'document.getElementById("field").value', tab.session)
      answers[`${label}TypedText`] = typed === 'typed'
      answers[`${label}Clicked`] = (await evaluate(cdp, 'String(window.clicks || 0)', tab.session)) === '1'
    }
    const back = await openTab(cdp, 'back', form)
    await cdp.call('Target.activateTarget', { targetId: front.targetId }, { sessionId: null })
    await wait(1_000)
    await tryInput('backgroundTab', back)
    const own = await openTab(cdp, 'own-window', form, { newWindow: true })
    await cdp.call('Target.activateTarget', { targetId: front.targetId }, { sessionId: null })
    await wait(1_000)
    await tryInput('ownWindowTab', own)
  } finally {
    cdp.close()
  }
})

providerCase('step 4: a rel=noopener popup reports its opener', async ({ provider, answers, track }) => {
  const session = await provider.createSession({
    timeoutSeconds: sessionTimeoutSeconds, viewport: { width: 1280, height: 900 },
  })
  track(session.id)
  const cdp = await connectCdp(session.connectUrl, { callTimeoutMs: 20_000 })
  try {
    const link = '<a href="https://example.com/?nessie_popup=noopener" target="_blank" rel="noopener"'
      + ' style="position:fixed;left:0;top:0;width:300px;height:150px;display:block">open</a>'
    const opener = await openTab(cdp, 'opener', link)
    await cdp.call('Target.activateTarget', { targetId: opener.targetId }, { sessionId: null })
    const before = new Set((await cdp.targets()).map((target) => target.targetId))
    await click(cdp, opener.session)
    const popup = await waitFor(async () => {
      const result = await cdp.call('Target.getTargets', {}, { sessionId: null })
      const infos = Array.isArray(result.targetInfos) ? result.targetInfos as Array<Record<string, unknown>> : []
      return infos.find((info) => info.type === 'page' && !before.has(String(info.targetId)))
    }, (info) => Boolean(info))
    answers.popupOpened = Boolean(popup)
    answers.popupReportsOpener = popup?.openerId === opener.targetId
    answers.popupCanAccessOpener = typeof popup?.canAccessOpener === 'boolean' ? popup.canAccessOpener : null
  } finally {
    cdp.close()
  }
})

providerCase('step 4: keepAlive keeps a session with no connection, if the plan allows it', async ({
  provider, answers, track,
}) => {
  let session: Awaited<ReturnType<ProviderClient['createSession']>>
  try {
    session = await provider.createSession({ timeoutSeconds: sessionTimeoutSeconds, keepAlive: true })
  } catch (error) {
    const status = error && typeof error === 'object' ? (error as { status?: unknown }).status : null
    answers.keepAliveAccepted = false
    answers.keepAliveRefusalStatus = typeof status === 'number' ? status : null
    return
  }
  track(session.id)
  answers.keepAliveAccepted = true
  const cdp = await connectCdp(session.connectUrl, { callTimeoutMs: 20_000 })
  await cdp.targets()
  cdp.close()
  await wait(10_000)
  answers.runningTenSecondsAfterLastConnectionLeft = await stillRunning(session.connectUrl)
})
