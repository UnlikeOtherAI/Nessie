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
