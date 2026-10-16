import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { JSDOM } from 'jsdom'

/*
 * The signup forms' embed script (api/src/newsletter-embed/embed.js) on a
 * page of somebody's own site: the snippet as the plan's markup contract
 * draws it (docs/plans/2026-10-16-newsletter-signup-forms.md → "The snippet"),
 * the inline config pushed as the snippet pushes it, and the API's answer
 * from a fetch that is a function.
 */

const SCRIPT = readFileSync(new URL('../src/newsletter-embed/embed.js', import.meta.url), 'utf8')
const API = 'https://api.nessie.test'
const FORM_A = '0f6c1c3e-6b7a-4d7e-9a43-2b8f4d0a1a01'
const FORM_B = '7d2e9b10-3c4f-4a5b-8c6d-9e0f1a2b3c4d'
const WORDS = {
  email: 'Please enter a valid email address.',
  failed: 'Something went wrong. Please try again.',
  required: 'This field is required.',
}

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

type Call = {
  init: { body: string; credentials: string; headers: Record<string, string>; method: string }
  url: string
}
type Reply = { json: () => Promise<unknown>; ok: boolean; status: number }

/** The API as the page reaches it: every call kept, each answered by the test. */
const api = (answer: (call: Call) => Promise<Reply> | Reply) => {
  const calls: Call[] = []
  const fetch = async (url: string, init: Call['init']): Promise<Reply> => {
    const call = { init, url }
    calls.push(call)
    return answer(call)
  }
  return { calls, fetch }
}

const answers = (body: unknown): Reply => ({ json: async () => body, ok: true, status: 200 })

const pageWith = (forms: string[], options: { fetch?: unknown; queueFirst?: boolean } = {}) => {
  const dom = new JSDOM(`<!doctype html><html><body><p>A café's own page.</p>${forms.map(snippet).join('')}</body></html>`, {
    runScripts: 'outside-only', url: 'https://cafe.example/news',
  })
  const { window } = dom
  Object.assign(window, { fetch: options.fetch })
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
  return { loadScript, pushConfig, window, formOf }
}

/** Lets the page's promise chain run to its end. */
const settle = async () => {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve))
}

test('the script is one small file with nothing to load', () => {
  assert.ok(Buffer.byteLength(SCRIPT, 'utf8') < 6 * 1024, `${Buffer.byteLength(SCRIPT, 'utf8')} bytes`)
  assert.ok(!/\b(import|require)\s*\(/.test(SCRIPT) && !/\bjQuery\b|\$\(/.test(SCRIPT), 'no dependencies')
})

test('a submit is checked with the form\'s own words, every field at fault marked and the first focused', async () => {
  const server = api(() => answers({ field: null, msg: 'ok', result: 'success' }))
  const page = pageWith([FORM_A], { fetch: server.fetch })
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
  assert.ok(!form.topic.classList.contains('nessie_inline_error'))
  await settle()
  assert.equal(server.calls.length, 0)
})

test('a good submit posts the form to post-json, shows the answer and empties the form', async () => {
  let reply: (value: Reply) => void = () => undefined
  const server = api(() => new Promise<Reply>((resolve) => { reply = resolve }))
  const page = pageWith([FORM_A], { fetch: server.fetch })
  const form = page.formOf(FORM_A)
  form.email.value = 'jana@example.com'
  form.firstName.value = 'Jana Nováková & co'
  form.topic.value = 'beans'

  assert.equal(form.submit().defaultPrevented, true, 'the script posts it, not the browser')
  assert.equal(form.button.disabled, true, 'the button waits while the answer is coming')
  assert.equal(form.submit().defaultPrevented, true, 'a second press while waiting')
  assert.equal(server.calls.length, 1, 'posts nothing more')

  const [call] = server.calls
  assert.ok(call)
  assert.equal(call.url, `${API}/api/newsletter/subscribe/post-json?f=${FORM_A}`)
  assert.equal(call.init.method, 'POST')
  assert.equal(call.init.credentials, 'omit', 'the site\'s visitor sends no cookies to Nessie')
  assert.equal(call.init.headers.Accept, 'application/json')
  assert.match(call.init.headers['Content-Type'] ?? '', /^application\/x-www-form-urlencoded/)
  assert.deepEqual(Object.fromEntries(new URLSearchParams(call.init.body)), {
    EMAIL: 'jana@example.com',
    FNAME: 'Jana Nováková & co',
    TOPIC: 'beans',
    [`b_${FORM_A.replaceAll('-', '')}`]: '',
  }, 'every field by its tag, and the honeypot posted empty')

  reply(answers({ field: null, msg: 'Almost finished. Please confirm your address.', result: 'success' }))
  await settle()
  assert.equal(form.success.textContent, 'Almost finished. Please confirm your address.')
  assert.equal(form.success.style.display, 'block')
  assert.equal(form.error.style.display, 'none')
  assert.deepEqual([form.email.value, form.firstName.value, form.topic.value], ['', '', ''], 'the form is reset')
  assert.equal(form.button.disabled, false)
})

test('a refusal is shown, and the field it names is marked and focused', async () => {
  const refusals = [
    { field: 'EMAIL', msg: 'Please enter a valid email address.', result: 'error' },
    { field: null, msg: 'Too many attempts for this address. Please try again in a few minutes.', result: 'error' },
  ]
  const server = api(() => answers(refusals.shift()))
  const page = pageWith([FORM_A], { fetch: server.fetch })
  const form = page.formOf(FORM_A)
  form.email.value = 'jana@example.com'
  form.topic.value = 'beans'

  form.submit()
  await settle()
  assert.equal(form.error.textContent, 'Please enter a valid email address.')
  assert.equal(form.error.style.display, 'block')
  assert.equal(form.success.style.display, 'none')
  assert.deepEqual(form.inline(), { EMAIL: 'Please enter a valid email address.' })
  assert.equal(page.window.document.activeElement, form.email)
  assert.equal(form.email.value, 'jana@example.com', 'what they typed stays, to be corrected')

  form.submit()
  await settle()
  assert.equal(form.error.textContent, 'Too many attempts for this address. Please try again in a few minutes.')
  assert.deepEqual(form.inline(), {}, 'a whole-form refusal marks no field')
  assert.equal(form.button.disabled, false)
})

test('a failed request says the form\'s words for it, and the form can be sent again', async () => {
  const outcomes: Array<() => Reply> = [
    () => { throw new TypeError('Failed to fetch') },
    () => ({ json: async () => { throw new SyntaxError('Unexpected token <') }, ok: false, status: 502 }),
    () => answers({ unexpected: true }),
  ]
  const server = api(() => (outcomes.shift() ?? (() => answers(null)))())
  const page = pageWith([FORM_A], { fetch: server.fetch })
  const form = page.formOf(FORM_A)
  form.email.value = 'jana@example.com'
  form.topic.value = 'beans'
  for (const outcome of ['no network', 'a gateway error', 'an answer of another shape']) {
    form.submit()
    await settle()
    assert.equal(form.error.textContent, WORDS.failed, outcome)
    assert.equal(form.error.style.display, 'block', outcome)
    assert.equal(form.button.disabled, false, outcome)
    assert.equal(form.email.value, 'jana@example.com', outcome)
  }
  assert.equal(server.calls.length, 3)
})

test('two forms on one page each answer for themselves', async () => {
  const server = api((call) => answers({ field: null, msg: `Thanks from ${new URL(call.url).searchParams.get('f')}`,
    result: 'success' }))
  const page = pageWith([FORM_A, FORM_B], { fetch: server.fetch })
  const first = page.formOf(FORM_A)
  const second = page.formOf(FORM_B)

  second.email.value = 'petr@example.com'
  second.topic.value = 'beans'
  second.submit()
  await settle()
  assert.deepEqual(server.calls.map((call) => call.url), [`${API}/api/newsletter/subscribe/post-json?f=${FORM_B}`])
  assert.equal(second.success.textContent, `Thanks from ${FORM_B}`)
  assert.equal(first.success.style.display, 'none', 'the other form says nothing')

  first.submit()
  assert.deepEqual(first.inline(), { EMAIL: WORDS.required, TOPIC: WORDS.required })
  assert.deepEqual(second.inline(), {}, 'and the other form is not marked')
  assert.equal(second.success.style.display, 'block', 'nor cleared')
})

test('a config queued before the script arrives is taken up, and a second copy of the script changes nothing', async () => {
  const server = api(() => answers({ field: null, msg: 'Almost finished.', result: 'success' }))
  const page = pageWith([FORM_A], { fetch: server.fetch, queueFirst: true })
  const form = page.formOf(FORM_A)
  form.email.value = 'jana@example.com'
  form.topic.value = 'beans'
  form.submit()
  await settle()
  assert.equal(server.calls.length, 1)
  assert.equal(form.success.textContent, 'Almost finished.')

  // A second snippet on the page loads the script again and pushes its config again.
  page.loadScript()
  page.pushConfig(FORM_A)
  form.email.value = 'jana@example.com'
  form.topic.value = 'beans'
  form.submit()
  await settle()
  assert.equal(server.calls.length, 2, 'one post per submit, not one per copy of the script')
})

test('without fetch the browser\'s own post goes ahead, once the fields are right', () => {
  const page = pageWith([FORM_A])
  const form = page.formOf(FORM_A)
  assert.equal(form.submit().defaultPrevented, true, 'still checked first')
  form.email.value = 'jana@example.com'
  form.topic.value = 'beans'
  assert.equal(form.submit().defaultPrevented, false, 'then posted as a plain form')
  assert.deepEqual(form.inline(), {})
})

test('a form with no config is left to the page', () => {
  const page = pageWith([])
  page.window.document.body.insertAdjacentHTML('beforeend', snippet(FORM_B))
  const form = page.formOf(FORM_B)
  assert.equal(form.submit().defaultPrevented, false)
  assert.deepEqual(form.inline(), {})
})
