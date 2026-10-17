import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'
import vm from 'node:vm'

import { createChallenge, verifySolution, type Challenge } from 'altcha-lib'
import { deriveKey as pbkdf2 } from 'altcha-lib/algorithms/pbkdf2'
import { deriveKey as sha } from 'altcha-lib/algorithms/sha'
import { JSDOM } from 'jsdom'

import { minifyNewsletterEmbed } from '../scripts/copy-static.mjs'
import { readAltchaPayload, solveAltchaChallenge } from './support/altcha-solution.js'

/*
 * The signup forms' embed script on a page of somebody's own site, as the API
 * serves it (minified by the build): the snippet as the renderer draws it,
 * the inline config pushed as the snippet pushes it, and the API as a fetch
 * that is a function, issuing real ALTCHA challenges with altcha-lib and
 * checking each posted solution with altcha-lib's own verifier.
 */

const SOURCE = readFileSync(new URL('../src/newsletter-embed/embed.js', import.meta.url), 'utf8')
const SCRIPT = minifyNewsletterEmbed(SOURCE)
const API = 'https://api.nessie.test'
const FORM_A = '0f6c1c3e-6b7a-4d7e-9a43-2b8f4d0a1a01'
const FORM_B = '7d2e9b10-3c4f-4a5b-8c6d-9e0f1a2b3c4d'
const SECRETS = { hmacKeySignatureSecret: 'test-key-secret', hmacSignatureSecret: 'test-challenge-secret' }
const WORDS = {
  email: 'Please enter a valid email address.',
  failed: 'Something went wrong. Please try again.',
  required: 'This field is required.',
}
const CHALLENGE_REFUSED = 'Please complete the check above the button and try again.'

const snippet = (id: string): string => `
<div id="nessie_embed_signup" class="nessie-signup nessie-signup--classic" lang="en-GB">
<form action="${API}/api/newsletter/subscribe/post?f=${id}" method="post" id="nessie-embedded-subscribe-form"
      name="nessie-embedded-subscribe-form" class="validate" data-nessie-form="${id}" target="_self" novalidate>
<div id="nessie_embed_signup_scroll">
<h2 class="nessie-title">Monthly roast notes</h2>
<div class="nessie-field-group" data-nessie-field="EMAIL">
  <label for="nessie-EMAIL">Email address <span class="asterisk">*</span></label>
  <input type="email" name="EMAIL" class="required email" id="nessie-EMAIL" required value="" autocomplete="email">
</div>
<div class="nessie-field-group" data-nessie-field="FNAME">
  <label for="nessie-FNAME">First name</label>
  <input type="text" name="FNAME" class="text" id="nessie-FNAME" value="">
</div>
<div class="nessie-field-group" data-nessie-field="TOPIC">
  <label for="nessie-TOPIC">Topic <span class="asterisk">*</span></label>
  <select name="TOPIC" class="select" id="nessie-TOPIC"><option value=""></option><option value="beans">Beans</option></select>
</div>
<div id="nessie-responses" class="clear">
  <div class="response" id="nessie-error-response" style="display:none" role="alert"></div>
  <div class="response" id="nessie-success-response" style="display:none" role="status"></div>
</div>
<div aria-hidden="true" style="position:absolute;left:-5000px;">
  <input type="text" name="b_${id.replaceAll('-', '')}" tabindex="-1" value="" autocomplete="off">
</div>
<div class="clear nessie-actions">
  <input type="submit" name="subscribe" id="nessie-embedded-subscribe" class="button" value="Subscribe">
</div>
</div>
</form>
</div>`

const configOf = (id: string) => ({
  fields: [
    { kind: 'email', label: 'Email address', required: true, tag: 'EMAIL' },
    { kind: 'text', label: 'First name', required: false, tag: 'FNAME' },
    { kind: 'choice', label: 'Topic', required: true, tag: 'TOPIC' },
  ],
  id,
  words: WORDS,
})

/** A real challenge, as the API issues one but cheap: few rounds, and a counter near the start. */
const issue = (options: { algorithm?: string; counter?: number; expiresInMs?: number } = {}): Promise<Challenge> => {
  const algorithm = options.algorithm ?? 'PBKDF2/SHA-256'
  return createChallenge({
    algorithm, cost: 3, counter: options.counter ?? 6,
    deriveKey: algorithm.startsWith('PBKDF2/') ? pbkdf2 : sha,
    expiresAt: new Date(Date.now() + (options.expiresInMs ?? 600_000)), ...SECRETS,
  })
}

/** What the API's verifier would say of a posted `altcha` field. */
const verified = async (altcha: string | undefined): Promise<boolean> => {
  if (!altcha) return false
  const { challenge, solution } = readAltchaPayload(altcha)
  const deriveKey = challenge.parameters.algorithm.startsWith('PBKDF2/') ? pbkdf2 : sha
  return (await verifySolution({ challenge, deriveKey, solution, ...SECRETS })).verified
}

type Init = { body?: string; credentials?: string; headers?: Record<string, string>; method?: string }
type Reply = { json: () => Promise<unknown>; ok: boolean; status: number }
type Post = { fields: Record<string, string>; init: Init; url: string }

const answers = (body: unknown): Reply => ({ json: async () => body, ok: true, status: 200 })

/**
 * The API as the page reaches it. Challenge fetches are kept with the
 * challenge each was given; posts with their fields; each is answered by the test.
 */
const nessie = (options: {
  challenge?: (url: string) => Promise<Challenge | null>
  answer?: (post: Post) => Reply | Promise<Reply>
} = {}) => {
  const challenges: Array<{ challenge: Challenge | null; init: Init; url: string }> = []
  const posts: Post[] = []
  const fetch = async (url: string, init: Init = {}): Promise<Reply> => {
    if (url.endsWith('/challenge')) {
      const challenge = await (options.challenge ?? (() => issue()))(url)
      challenges.push({ challenge, init, url })
      if (!challenge) throw new TypeError('Failed to fetch')
      return answers(challenge)
    }
    const post = { fields: Object.fromEntries(new URLSearchParams(init.body ?? '')), init, url }
    posts.push(post)
    return (options.answer ?? (() => answers({ field: null, msg: 'Almost finished.', result: 'success' })))(post)
  }
  return { challenges, fetch, posts }
}

/** Workers as a browser runs them: the posted source alone, in a context of its own, with WebCrypto. */
const installWorkers = (window: JSDOM['window'], options: { refuse?: boolean } = {}) => {
  const sources = new Map<string, Blob>()
  const started: string[] = []
  window.URL.createObjectURL = (blob: Blob) => {
    const url = `blob:${API}/${sources.size}`
    sources.set(url, blob)
    return url
  }
  window.URL.revokeObjectURL = () => undefined
  class PageWorker {
    onerror: ((event: unknown) => void) | null = null
    onmessage: ((event: { data: unknown }) => void) | null = null
    private stopped = false
    constructor(private readonly url: string) { started.push(url) }
    postMessage(data: unknown) {
      if (options.refuse) return void setImmediate(() => this.onerror?.({ message: 'Refused by the page' }))
      void sources.get(this.url)!.text().then((code) => {
        const scope = vm.createContext({
          crypto: globalThis.crypto,
          postMessage: (result: unknown) => { if (!this.stopped) this.onmessage?.({ data: result }) },
        })
        vm.runInContext(code, scope)
        ;(scope.onmessage as (event: { data: unknown }) => void)({ data })
      })
    }
    terminate() { this.stopped = true }
  }
  Object.assign(window, { Worker: PageWorker })
  return { started }
}

const pageWith = (t: TestContext, forms: string[], options: {
  fetch?: unknown; queueFirst?: boolean; workers?: { refuse?: boolean }
} = {}) => {
  const dom = new JSDOM(`<!doctype html><html><body><p>A café's own page.</p>${forms.map(snippet).join('')}</body></html>`, {
    runScripts: 'outside-only', url: 'https://cafe.example/news',
  })
  const { window } = dom
  t.after(() => window.close())
  const subtle = globalThis.crypto.subtle
  const derived = { count: 0 }
  // The page's WebCrypto, counting the work done with it.
  const crypto = {
    subtle: {
      deriveBits: (...args: Parameters<SubtleCrypto['deriveBits']>) => { derived.count += 1; return subtle.deriveBits(...args) },
      digest: (...args: Parameters<SubtleCrypto['digest']>) => { derived.count += 1; return subtle.digest(...args) },
      importKey: (...args: Parameters<SubtleCrypto['importKey']>) => subtle.importKey(...args),
    },
  }
  Object.defineProperty(window, 'crypto', { configurable: true, value: crypto })
  // jsdom reports the host's own cores; the page is a four-core device wherever the suite runs.
  Object.defineProperty(window.navigator, 'hardwareConcurrency', { configurable: true, value: 4 })
  Object.assign(window, { fetch: options.fetch })
  const workers = options.workers ? installWorkers(window, options.workers) : null
  const loadScript = () => window.eval(SCRIPT)
  // Exactly what the snippet's inline script says.
  const pushConfig = (id: string) =>
    window.eval(`(window.nessieSignup=window.nessieSignup||[]).push(${JSON.stringify(configOf(id))});`)
  if (options.queueFirst) {
    for (const id of forms) pushConfig(id)
    loadScript()
  } else {
    loadScript()
    for (const id of forms) pushConfig(id)
  }
  const formOf = (id: string) => {
    const form = window.document.querySelector<HTMLFormElement>(`form[data-nessie-form="${id}"]`)
    assert.ok(form)
    const field = <T extends Element>(selector: string) => {
      const found = form.querySelector<T>(selector)
      assert.ok(found, selector)
      return found
    }
    return {
      button: field<HTMLInputElement>('#nessie-embedded-subscribe'),
      email: field<HTMLInputElement>('[name="EMAIL"]'),
      error: field<HTMLDivElement>('#nessie-error-response'),
      firstName: field<HTMLInputElement>('[name="FNAME"]'),
      /** Fills the form as a person would, focusing the first field. */
      fill: (email = 'jana@example.com') => {
        field<HTMLInputElement>('[name="EMAIL"]').focus()
        field<HTMLInputElement>('[name="EMAIL"]').value = email
        field<HTMLSelectElement>('[name="TOPIC"]').value = 'beans'
      },
      form,
      /** The words under each field at fault, by its name. */
      inline: () => Object.fromEntries([...form.querySelectorAll('div.nessie_inline_error')]
        .map((note) => [(note.previousElementSibling as HTMLInputElement).name, note.textContent])),
      submit: () => {
        const event = new window.Event('submit', { bubbles: true, cancelable: true })
        form.dispatchEvent(event)
        return event
      },
      success: field<HTMLDivElement>('#nessie-success-response'),
      topic: field<HTMLSelectElement>('[name="TOPIC"]'),
    }
  }
  return { derived, formOf, loadScript, pushConfig, window, workers }
}

/** Lets the page's promise chains run until the condition holds. */
const until = async (condition: () => boolean, what: string) => {
  const deadline = Date.now() + 10_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

test('the script as served is one small file with nothing to load', () => {
  const size = Buffer.byteLength(SCRIPT, 'utf8')
  assert.ok(size < 8 * 1024, `${size} bytes served`)
  assert.ok(!/\b(import|require)\s*\(/.test(SCRIPT) && !/\bjQuery\b/.test(SCRIPT), 'no dependencies')
  assert.ok(!/=>|\bconst\b|\blet\b|`/.test(SCRIPT), 'still ES5 after the build')
})

test('every form fetches its challenge when the page loads, and does no work until a field is focused', async (t) => {
  const server = nessie()
  const page = pageWith(t, [FORM_A, FORM_B], { fetch: server.fetch })
  await until(() => server.challenges.length === 2, 'the challenges')
  assert.deepEqual(server.challenges.map((entry) => entry.url).sort(), [
    `${API}/api/newsletter/forms/${FORM_A}/challenge`, `${API}/api/newsletter/forms/${FORM_B}/challenge`,
  ].sort(), 'each form tells Nessie, from this page, that it is installed here')
  assert.ok(server.challenges.every((entry) => entry.init.credentials === 'omit'), 'with no cookies')
  await settle()
  assert.equal(page.derived.count, 0, 'a visitor who never touches the form costs nothing but the fetch')

  page.formOf(FORM_A).email.focus()
  await until(() => page.derived.count > 0, 'the work to start')
  page.formOf(FORM_A).firstName.focus()
  await settle()
  assert.equal(server.challenges.length, 2, 'the challenge fetched on load is the one solved; focus fetches nothing')
})

test('a solved challenge is posted as altcha, and the API\'s verifier accepts it', async (t) => {
  const server = nessie()
  const page = pageWith(t, [FORM_A], { fetch: server.fetch })
  const form = page.formOf(FORM_A)
  form.fill()
  form.submit()
  await until(() => server.posts.length === 1, 'the post')
  const [post] = server.posts
  assert.ok(post)
  assert.equal(post.url, `${API}/api/newsletter/subscribe/post-json?f=${FORM_A}`)
  assert.ok(await verified(post.fields.altcha), 'a solution altcha-lib verifies')
  const { challenge } = readAltchaPayload(post.fields.altcha!)
  assert.deepEqual(challenge, server.challenges[0]?.challenge, 'for the challenge the page was given, unchanged')
  assert.equal(post.fields[`b_${FORM_A.replaceAll('-', '')}`], '', 'the honeypot stays empty')
})

test('the shared test helper posts what the script posts, and it verifies', async () => {
  assert.ok(await verified(await solveAltchaChallenge(await issue())))
  assert.ok(await verified(await solveAltchaChallenge(await issue({ algorithm: 'SHA-256' }))))
})

test('the iterated SHA challenge is solved too', async (t) => {
  const server = nessie({ challenge: () => issue({ algorithm: 'SHA-256', counter: 9 }) })
  const page = pageWith(t, [FORM_A], { fetch: server.fetch })
  const form = page.formOf(FORM_A)
  form.fill()
  form.submit()
  await until(() => server.posts.length === 1, 'the post')
  assert.ok(await verified(server.posts[0]?.fields.altcha))
})

test('the work is shared between Workers, and done on the page when the page allows none', async (t) => {
  const pooled = nessie({ challenge: () => issue({ counter: 7 }) })
  const page = pageWith(t, [FORM_A], { fetch: pooled.fetch, workers: {} })
  const form = page.formOf(FORM_A)
  form.fill()
  form.submit()
  await until(() => pooled.posts.length === 1, 'the post')
  assert.equal(page.workers?.started.length, 4, 'four Workers, each trying every fourth counter')
  assert.equal(page.derived.count, 0, 'nothing was worked out on the page itself')
  assert.ok(await verified(pooled.posts[0]?.fields.altcha), 'and the Workers\' answer verifies')

  const refused = nessie()
  const strict = pageWith(t, [FORM_A], { fetch: refused.fetch, workers: { refuse: true } })
  const other = strict.formOf(FORM_A)
  other.fill()
  other.submit()
  await until(() => refused.posts.length === 1, 'the post')
  assert.ok(strict.derived.count > 0, 'a page whose policy refuses Workers gets the work done on the page')
  assert.ok(await verified(refused.posts[0]?.fields.altcha))
})

test('without a challenge the form still posts: a failed fetch on load is fetched again, then left out', async (t) => {
  let failing = 2
  const server = nessie({ challenge: async () => (failing-- > 0 ? null : issue()) })
  const page = pageWith(t, [FORM_A], { fetch: server.fetch })
  const form = page.formOf(FORM_A)
  form.fill()
  form.submit()
  await until(() => server.posts.length === 1, 'the post')
  assert.equal(server.challenges.length, 2, 'the load fetch failed, and the fresh one too')
  assert.equal(server.posts[0]?.fields.altcha, undefined, 'posted without one, for the server\'s own limits')
  assert.equal(form.success.textContent, 'Almost finished.')

  form.fill()
  form.submit()
  await until(() => server.posts.length === 2, 'the second post')
  assert.ok(await verified(server.posts[1]?.fields.altcha), 'the next submit fetches a fresh challenge and solves it')
})

test('a challenge that expired while the page sat open is replaced before it is solved', async (t) => {
  const issued: Challenge[] = []
  const server = nessie({ challenge: async () => {
    const challenge = await issue({ expiresInMs: issued.length === 0 ? 30_000 : 600_000 })
    issued.push(challenge)
    return challenge
  } })
  const page = pageWith(t, [FORM_A], { fetch: server.fetch })
  await until(() => server.challenges.length === 1, 'the load fetch')
  const form = page.formOf(FORM_A)
  form.fill()
  form.submit()
  await until(() => server.posts.length === 1, 'the post')
  assert.equal(server.challenges.length, 2)
  assert.deepEqual(readAltchaPayload(server.posts[0]!.fields.altcha!).challenge, issued[1])
})

test('a refused challenge shows the server\'s words, and the next attempt carries a fresh one', async (t) => {
  const replies = [
    { field: null, msg: CHALLENGE_REFUSED, result: 'error' },
    { field: null, msg: 'Almost finished.', result: 'success' },
  ]
  const server = nessie({ answer: () => answers(replies.shift()) })
  const page = pageWith(t, [FORM_A], { fetch: server.fetch })
  const form = page.formOf(FORM_A)
  form.fill()
  form.submit()
  await until(() => form.error.textContent === CHALLENGE_REFUSED, 'the refusal')
  assert.equal(form.error.style.display, 'block')
  await until(() => server.challenges.length === 2, 'a fresh challenge')
  form.submit()
  await until(() => server.posts.length === 2, 'the second post')
  const [first, second] = server.posts.map((post) => readAltchaPayload(post.fields.altcha!).challenge.parameters.nonce)
  assert.notEqual(first, second, 'a challenge is spent by one post')
  assert.ok(await verified(server.posts[1]?.fields.altcha))
  assert.equal(form.success.textContent, 'Almost finished.')
})

test('a managed challenge\'s own field is posted with the rest', async (t) => {
  const server = nessie()
  const page = pageWith(t, [FORM_A], { fetch: server.fetch })
  const form = page.formOf(FORM_A)
  // What Turnstile's script adds to the form once a visitor passes its check.
  form.form.insertAdjacentHTML('beforeend', '<input type="hidden" name="cf-turnstile-response" value="token-from-cloudflare">')
  form.fill()
  form.submit()
  await until(() => server.posts.length === 1, 'the post')
  assert.equal(server.posts[0]?.fields['cf-turnstile-response'], 'token-from-cloudflare')
})

test('a submit is checked with the form\'s own words, every field at fault marked and the first focused', async (t) => {
  const server = nessie()
  const page = pageWith(t, [FORM_A], { fetch: server.fetch })
  const form = page.formOf(FORM_A)

  assert.equal(form.submit().defaultPrevented, true, 'nothing is posted')
  assert.deepEqual(form.inline(), { EMAIL: WORDS.required, TOPIC: WORDS.required })
  assert.ok(form.email.classList.contains('nessie_inline_error'))
  assert.equal(form.email.getAttribute('aria-invalid'), 'true')
  assert.ok(!form.firstName.classList.contains('nessie_inline_error'), 'an optional field left empty is fine')
  assert.equal(page.window.document.activeElement, form.email, 'the first field at fault has the focus')

  form.email.value = 'jana@example'
  form.topic.value = 'beans'
  assert.equal(form.submit().defaultPrevented, true)
  assert.deepEqual(form.inline(), { EMAIL: WORDS.email }, 'the last submit\'s marks are cleared first')
  await settle()
  assert.equal(server.posts.length, 0)
})

test('a good submit posts every field to post-json, shows the answer and empties the form', async (t) => {
  let reply: (value: Reply) => void = () => undefined
  const server = nessie({ answer: () => new Promise<Reply>((resolve) => { reply = resolve }) })
  const page = pageWith(t, [FORM_A], { fetch: server.fetch })
  const form = page.formOf(FORM_A)
  form.fill()
  form.firstName.value = 'Jana Nováková & co'

  assert.equal(form.submit().defaultPrevented, true, 'the script posts it, not the browser')
  assert.equal(form.button.disabled, true, 'the button waits while the answer is coming')
  assert.equal(form.submit().defaultPrevented, true, 'a second press while waiting')
  await until(() => server.posts.length === 1, 'the post')
  await settle()
  assert.equal(server.posts.length, 1, 'posts nothing more')

  const [post] = server.posts
  assert.ok(post)
  assert.equal(post.init.method, 'POST')
  assert.equal(post.init.credentials, 'omit', 'the site\'s visitor sends no cookies to Nessie')
  assert.equal(post.init.headers?.Accept, 'application/json')
  assert.match(post.init.headers?.['Content-Type'] ?? '', /^application\/x-www-form-urlencoded/)
  const { altcha, ...fields } = post.fields
  assert.ok(altcha)
  assert.deepEqual(fields, {
    EMAIL: 'jana@example.com', FNAME: 'Jana Nováková & co', TOPIC: 'beans', [`b_${FORM_A.replaceAll('-', '')}`]: '',
  }, 'every field by its tag, and the honeypot posted empty')

  reply(answers({ field: null, msg: 'Almost finished. Please confirm your address.', result: 'success' }))
  await until(() => form.success.textContent !== '', 'the answer')
  assert.equal(form.success.textContent, 'Almost finished. Please confirm your address.')
  assert.equal(form.success.style.display, 'block')
  assert.equal(form.error.style.display, 'none')
  assert.deepEqual([form.email.value, form.firstName.value, form.topic.value], ['', '', ''], 'the form is reset')
  assert.equal(form.button.disabled, false)
})

test('a refusal is shown, and the field it names is marked and focused', async (t) => {
  const refusals = [
    { field: 'EMAIL', msg: 'Please enter a valid email address.', result: 'error' },
    { field: null, msg: 'Too many attempts for this address. Please try again in a few minutes.', result: 'error' },
  ]
  const server = nessie({ answer: () => answers(refusals.shift()) })
  const page = pageWith(t, [FORM_A], { fetch: server.fetch })
  const form = page.formOf(FORM_A)
  form.fill()

  form.submit()
  await until(() => form.error.textContent !== '', 'the first refusal')
  assert.equal(form.error.textContent, 'Please enter a valid email address.')
  assert.equal(form.success.style.display, 'none')
  assert.deepEqual(form.inline(), { EMAIL: 'Please enter a valid email address.' })
  assert.equal(page.window.document.activeElement, form.email)
  assert.equal(form.email.value, 'jana@example.com', 'what they typed stays, to be corrected')

  await until(() => !form.button.disabled, 'the button')
  form.submit()
  await until(() => server.posts.length === 2 && !form.button.disabled, 'the second refusal')
  assert.equal(form.error.textContent, 'Too many attempts for this address. Please try again in a few minutes.')
  assert.deepEqual(form.inline(), {}, 'a whole-form refusal marks no field')
})

test('a failed request says the form\'s words for it, and the form can be sent again', async (t) => {
  const outcomes: Array<() => Reply> = [
    () => { throw new TypeError('Failed to fetch') },
    () => ({ json: async () => { throw new SyntaxError('Unexpected token <') }, ok: false, status: 502 }),
    () => answers({ unexpected: true }),
  ]
  const server = nessie({ answer: () => (outcomes.shift() ?? (() => answers(null)))() })
  const page = pageWith(t, [FORM_A], { fetch: server.fetch })
  const form = page.formOf(FORM_A)
  form.fill()
  for (const [index, outcome] of ['no network', 'a gateway error', 'an answer of another shape'].entries()) {
    form.submit()
    await until(() => server.posts.length === index + 1 && !form.button.disabled, outcome)
    assert.equal(form.error.textContent, WORDS.failed, outcome)
    assert.equal(form.error.style.display, 'block', outcome)
    assert.equal(form.email.value, 'jana@example.com', outcome)
  }
})

test('two forms on one page each answer for themselves', async (t) => {
  const server = nessie({ answer: (post) => answers({
    field: null, msg: `Thanks from ${new URL(post.url).searchParams.get('f')}`, result: 'success',
  }) })
  const page = pageWith(t, [FORM_A, FORM_B], { fetch: server.fetch })
  const first = page.formOf(FORM_A)
  const second = page.formOf(FORM_B)

  second.fill('petr@example.com')
  second.submit()
  await until(() => second.success.textContent !== '', 'the answer')
  assert.deepEqual(server.posts.map((post) => post.url), [`${API}/api/newsletter/subscribe/post-json?f=${FORM_B}`])
  assert.equal(second.success.textContent, `Thanks from ${FORM_B}`)
  assert.equal(first.success.style.display, 'none', 'the other form says nothing')
  const nonce = readAltchaPayload(server.posts[0]!.fields.altcha!).challenge.parameters.nonce
  const forB = server.challenges.find((entry) => entry.url.includes(FORM_B))?.challenge?.parameters.nonce
  assert.equal(nonce, forB, 'each form solves its own challenge')

  first.submit()
  assert.deepEqual(first.inline(), { EMAIL: WORDS.required, TOPIC: WORDS.required })
  assert.deepEqual(second.inline(), {}, 'and the other form is not marked')
  assert.equal(second.success.style.display, 'block', 'nor cleared')
})

test('a config queued before the script arrives is taken up, and a second copy of the script changes nothing', async (t) => {
  const server = nessie()
  const page = pageWith(t, [FORM_A], { fetch: server.fetch, queueFirst: true })
  const form = page.formOf(FORM_A)
  form.fill()
  form.submit()
  await until(() => form.success.textContent === 'Almost finished.', 'the answer')
  assert.equal(server.posts.length, 1)

  // A second snippet on the page loads the script again and pushes its config again.
  page.loadScript()
  page.pushConfig(FORM_A)
  await until(() => !form.button.disabled, 'the button')
  form.fill()
  form.submit()
  await until(() => server.posts.length === 2, 'the second post')
  await settle()
  assert.equal(server.posts.length, 2, 'one post per submit, not one per copy of the script')
})

test('without fetch the browser\'s own post goes ahead, once the fields are right', (t) => {
  const page = pageWith(t, [FORM_A])
  const form = page.formOf(FORM_A)
  assert.equal(form.submit().defaultPrevented, true, 'still checked first')
  form.fill()
  assert.equal(form.submit().defaultPrevented, false, 'then posted as a plain form')
  assert.deepEqual(form.inline(), {})
})

test('a form with no config is left to the page', (t) => {
  const page = pageWith(t, [])
  page.window.document.body.insertAdjacentHTML('beforeend', snippet(FORM_B))
  const form = page.formOf(FORM_B)
  assert.equal(form.submit().defaultPrevented, false)
  assert.deepEqual(form.inline(), {})
})
