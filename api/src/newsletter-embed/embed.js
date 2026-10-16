/*
 * Nessie signup forms (docs/standards/newsletter.md → "Signup forms"). Served
 * as written by GET /api/newsletter/embed.js; under 6 KB, no dependencies.
 * Snippets push their configs onto window.nessieSignup, in either order.
 */
(function (window, document) {
  'use strict'
  var queue = window.nessieSignup
  // Loaded twice by two snippets: the first one already listens.
  if (queue && queue.push && queue.push.nessie) return

  var INLINE = 'nessie_inline_error'
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  var configs = Object.create(null)

  var remember = function (config) {
    if (config && typeof config.id === 'string') configs[config.id] = config
  }

  var inputOf = function (form, tag) {
    return form.querySelector('[name="' + tag + '"]')
  }

  var say = function (form, id, text) {
    var box = form.querySelector('#' + id)
    if (!box) return
    box.textContent = text || ''
    box.style.display = text ? 'block' : 'none'
  }

  var clear = function (form) {
    var notes = form.querySelectorAll('div.' + INLINE)
    for (var i = 0; i < notes.length; i++) notes[i].parentNode.removeChild(notes[i])
    var marked = form.querySelectorAll('.' + INLINE)
    for (var j = 0; j < marked.length; j++) {
      marked[j].classList.remove(INLINE)
      marked[j].removeAttribute('aria-invalid')
    }
    say(form, 'nessie-error-response', '')
    say(form, 'nessie-success-response', '')
  }

  var mark = function (input, text) {
    input.classList.add(INLINE)
    input.setAttribute('aria-invalid', 'true')
    var note = document.createElement('div')
    note.className = INLINE
    note.textContent = text || ''
    input.parentNode.insertBefore(note, input.nextSibling)
  }

  // Marks every field at fault; answers the first, or null.
  var check = function (form, config) {
    var words = config.words || {}
    var fields = config.fields || []
    var first = null
    for (var i = 0; i < fields.length; i++) {
      var input = inputOf(form, fields[i].tag)
      if (!input) continue
      var value = String(input.value || '').trim()
      var problem = null
      if (fields[i].required && !value) problem = words.required
      else if (fields[i].kind === 'email' && value && !EMAIL.test(value)) problem = words.email
      if (problem === null) continue
      mark(input, problem)
      first = first || input
    }
    return first
  }

  // The fields, urlencoded as the browser's own post sends them.
  var encode = function (form) {
    var pairs = []
    new window.FormData(form).forEach(function (value, key) {
      if (typeof value === 'string') pairs.push(encodeURIComponent(key) + '=' + encodeURIComponent(value))
    })
    return pairs.join('&').replace(/%20/g, '+')
  }

  var hold = function (form, held) {
    form.nessieBusy = held
    var buttons = form.querySelectorAll('[type="submit"],button:not([type])')
    for (var i = 0; i < buttons.length; i++) buttons[i].disabled = held
  }

  var answer = function (form, config, reply) {
    var failed = (config.words || {}).failed
    if (reply && reply.result === 'success') {
      form.reset()
      say(form, 'nessie-success-response', reply.msg || config.successMessage || '')
      return
    }
    if (!reply || reply.result !== 'error') return say(form, 'nessie-error-response', failed)
    say(form, 'nessie-error-response', reply.msg || failed)
    var input = reply.field ? inputOf(form, reply.field) : null
    if (!input) return
    mark(input, reply.msg)
    input.focus()
  }

  var submit = function (event) {
    var form = event.target
    var config = form && form.getAttribute ? configs[form.getAttribute('data-nessie-form')] : null
    if (!config) return
    if (form.nessieBusy) return event.preventDefault()
    clear(form)
    var first = check(form, config)
    if (first) {
      event.preventDefault()
      first.focus()
      return
    }
    if (!window.fetch || !window.FormData) return
    event.preventDefault()
    hold(form, true)
    window.fetch(String(form.getAttribute('action') || '').replace('/post?', '/post-json?'), {
      body: encode(form),
      credentials: 'omit',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      method: 'POST',
    }).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status)
      return response.json()
    }).then(function (reply) {
      answer(form, config, reply)
    }).catch(function () {
      say(form, 'nessie-error-response', (config.words || {}).failed)
    }).then(function () {
      hold(form, false)
    })
  }

  var list = queue && typeof queue.length === 'number' ? queue : []
  for (var i = 0; i < list.length; i++) remember(list[i])
  var push = function () {
    for (var j = 0; j < arguments.length; j++) remember(arguments[j])
    return list.length
  }
  push.nessie = true
  list.push = push
  window.nessieSignup = list
  document.addEventListener('submit', submit, true)
})(window, document)
