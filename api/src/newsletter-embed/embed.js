/*
 * Nessie signup and contact forms (docs/standards/newsletter-signup-forms.md,
 * docs/standards/contact-forms.md). ES5, no dependencies; the API's build serves it minified,
 * under 8 KB (api/scripts/copy-static.mjs). Configs queue on window.nessieSignup in any order;
 * one with `kind: 'contact'` is a contact form, any other a signup form. Each form fetches a
 * proof-of-work challenge (ALTCHA v2) on load, which tells Nessie where it is installed; its
 * first focus solves it while the person types, and the solution is posted as `altcha`.
 */
(function (window, document) {
  'use strict'
  var queue = window.nessieSignup
  // Loaded twice by two snippets: the first one already listens.
  if (queue && queue.push && queue.push.nessie) return

  var INLINE = 'nessie_inline_error'
  var FAULT = 'nessie-error-response'
  var DONE = 'nessie-success-response'
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  var configs = Object.create(null)

  // A form's config; every form it names fetches its challenge now, without holding anything up.
  var remember = function (config) {
    if (!config || typeof config.id !== 'string') return
    configs[config.id] = config
    var forms = document.querySelectorAll('form[data-nessie-form="' + config.id + '"]')
    for (var i = 0; i < forms.length && window.fetch; i++) {
      if (!forms[i].nessieLoaded) forms[i].nessieLoaded = fetchChallenge(forms[i], config)
    }
  }
  var contact = function (config) { return config.kind === 'contact' }
  var inputOf = function (form, tag) { return form.querySelector('[name="' + tag + '"]') }
  // What an error marks: a contact form's option list is its fieldset; any other field is its input.
  var targetOf = function (form, config, tag) {
    var group = contact(config) && form.querySelector('fieldset#nessie-' + tag)
    return group || inputOf(form, tag)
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
    say(form, FAULT, '')
    say(form, DONE, '')
  }
  var mark = function (input, text) {
    input.classList.add(INLINE)
    input.setAttribute('aria-invalid', 'true')
    var note = document.createElement('div')
    note.className = INLINE
    note.textContent = text || ''
    // A tick box sits inside its label; its note goes under the label, in the field group.
    var after = input.type === 'checkbox' && input.parentNode.tagName === 'LABEL' ? input.parentNode : input
    after.parentNode.insertBefore(note, after.nextSibling)
  }

  // A contact form's field at fault, as its kind asks: ticked, chosen, filled, an address, not too long.
  var fault = function (form, config, field, input) {
    var words = config.words || {}
    var limits = config.limits || {}
    var kind = field.kind
    if (kind === 'radio' || kind === 'checkboxes') {
      return field.required && !form.querySelector('[name="' + field.tag + '"]:checked') ? words.required : null
    }
    if (kind === 'checkbox' || kind === 'consent') return field.required && !input.checked ? words.required : null
    var value = String(input.value || '').trim()
    return field.required && !value ? words.required
      : kind === 'email' && value && !EMAIL.test(value) ? words.email
        : value.length > (kind === 'textarea' ? limits.message : limits.value) ? words.tooLong : null
  }

  // Marks every field at fault; answers the first, or null.
  var check = function (form, config) {
    var words = config.words || {}
    var fields = config.fields || []
    var first = null
    for (var i = 0; i < fields.length; i++) {
      var input = targetOf(form, config, fields[i].tag)
      var value = input ? String(input.value || '').trim() : ''
      var problem = !input ? null : contact(config) ? fault(form, config, fields[i], inputOf(form, fields[i].tag))
        : fields[i].required && !value ? words.required
          : fields[i].kind === 'email' && value && !EMAIL.test(value) ? words.email : null
      if (problem === null) continue
      mark(input, problem)
      first = first || input
    }
    return first
  }

  // Every field of the form, urlencoded as the browser's own post sends them.
  var encode = function (form) {
    var pairs = []
    new window.FormData(form).forEach(function (value, key) {
      if (typeof value === 'string') pairs.push(encodeURIComponent(key) + '=' + encodeURIComponent(value))
    })
    return pairs.join('&').replace(/%20/g, '+')
  }
  var read = function (response) {
    if (!response.ok) throw new Error('HTTP ' + response.status)
    return response.json()
  }

  // The counter whose KDF(nonce + uint32be(counter), salt, cost) starts with keyPrefix, as
  // altcha-lib derives it. Self-contained, because a Worker runs its source.
  var solve = function (p, at, step, crypto, until) {
    var bytes = function (hex) {
      var out = new Uint8Array(hex.length / 2)
      for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16)
      return out
    }
    var nonce = bytes(p.nonce)
    var salt = bytes(p.salt)
    var size = p.keyLength || 32
    var kdf = p.algorithm.indexOf('PBKDF2/') === 0
    var hash = kdf ? p.algorithm.slice(7) : p.algorithm
    var subtle = crypto.subtle
    var key = function (counter) {
      var pass = new Uint8Array(nonce.length + 4)
      pass.set(nonce)
      new DataView(pass.buffer).setUint32(nonce.length, counter)
      if (kdf) {
        return subtle.importKey('raw', pass, 'PBKDF2', false, ['deriveBits']).then(function (base) {
          return subtle.deriveBits({ hash: hash, iterations: p.cost, name: 'PBKDF2', salt: salt }, base, size * 8)
        })
      }
      var data = new Uint8Array(salt.length + pass.length)
      data.set(salt)
      data.set(pass, salt.length)
      var round = function (input, left) {
        return subtle.digest(hash, input).then(function (out) { return --left ? round(out, left) : out.slice(0, size) })
      }
      return round(data, Math.max(1, p.cost))
    }
    var next = function (counter) {
      if (counter > 4294967295 || Date.now() > until) return null
      return key(counter).then(function (bits) {
        var view = new Uint8Array(bits)
        for (var hex = '', i = 0; i < view.length; i++) hex += (view[i] < 16 ? '0' : '') + view[i].toString(16)
        return hex.indexOf(p.keyPrefix.toLowerCase()) ? next(counter + step) : { counter: counter, derivedKey: hex }
      })
    }
    return Promise.resolve(next(at))
  }
  var SOURCE = 'onmessage=function(e){var d=e.data;(' + solve + ')(d.p,d.s,d.t,crypto,d.u)'
    + '.then(function(r){postMessage(r)},function(){postMessage(null)})}'

  // Every n-th counter in each of n Workers; on the page itself when it allows none.
  var work = function (p) {
    var until = Date.now() + 60000
    var here = function () { return solve(p, 0, 1, window.crypto, until) }
    var pool = []
    try {
      var url = window.URL.createObjectURL(new window.Blob([SOURCE], { type: 'text/javascript' }))
      while (pool.length < Math.min(4, window.navigator.hardwareConcurrency || 2)) pool.push(new window.Worker(url))
    } catch (error) {
      pool.forEach(function (worker) { worker.terminate() })
      return here()
    }
    return new Promise(function (resolve) {
      var left = pool.length
      var broken = 0
      var end = function (result) {
        if (!left || !(result || !--left)) return
        left = 0
        pool.forEach(function (worker) { worker.terminate() })
        window.URL.revokeObjectURL(url)
        resolve(result || (broken === pool.length ? here() : null))
      }
      pool.forEach(function (worker, index) {
        worker.onmessage = function (event) { end(event.data) }
        worker.onerror = function () { broken++; end(null) }
        worker.postMessage({ p: p, s: index, t: pool.length, u: until })
      })
    })
  }

  // A form's challenge, or null: one without the fields to solve, expired, or not fetched.
  var fetchChallenge = function (form, config) {
    var origin = new window.URL(form.getAttribute('action') || '', window.location.href).origin
    var path = contact(config) ? '/api/contact/forms/' : '/api/newsletter/forms/'
    return window.fetch(origin + path + encodeURIComponent(config.id) + '/challenge', {
      credentials: 'omit', headers: { 'Accept': 'application/json' },
    }).then(read).catch(function () { return null })
  }
  var usable = function (challenge) {
    var p = challenge && challenge.parameters
    return !!p && ['nonce', 'salt', 'algorithm', 'keyPrefix'].every(function (k) { return typeof p[k] === 'string' })
      && !(p.expiresAt * 1000 < Date.now() + 60000)
  }
  // The solution of one challenge at a time, from the first focus: the one fetched on load while it
  // is good, else a fresh one. Null where none could be had or solved; the post then goes without.
  var prepare = function (form, config) {
    if (form.nessieWork) return form.nessieWork
    var started = Date.now()
    var loaded = form.nessieLoaded
    form.nessieLoaded = null
    form.nessieWork = Promise.resolve(loaded).then(function (challenge) {
      return usable(challenge) ? challenge : fetchChallenge(form, config)
    }).then(function (challenge) {
      var p = usable(challenge) && challenge.parameters
      return p && work(p).then(function (solution) {
        if (!solution) return null
        solution.time = Date.now() - started
        var payload = { challenge: { parameters: p, signature: challenge.signature }, solution: solution }
        return window.btoa(JSON.stringify(payload))
      })
    }).catch(function () { return null })
    return form.nessieWork
  }
  // The solution rides with the post as the hidden field `altcha`, or the post goes without one.
  var carry = function (form, payload) {
    var field = inputOf(form, 'altcha')
    if (!payload) return field && field.parentNode.removeChild(field)
    if (!field) {
      field = form.appendChild(document.createElement('input'))
      field.type = 'hidden'
      field.name = 'altcha'
    }
    field.value = payload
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
      return say(form, DONE, reply.msg || config.successMessage || '')
    }
    // A challenge is good for one post: whatever went wrong, the next attempt has a fresh one.
    prepare(form, config)
    if (!reply || reply.result !== 'error') return say(form, FAULT, failed)
    say(form, FAULT, reply.msg || failed)
    var input = reply.field ? targetOf(form, config, reply.field) : null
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
      return first.focus()
    }
    if (!window.fetch || !window.FormData) return
    event.preventDefault()
    hold(form, true)
    var late = new Promise(function (resolve) { window.setTimeout(resolve, 30000, null) })
    Promise.race([prepare(form, config), late]).then(function (payload) {
      form.nessieWork = null
      carry(form, payload)
      return window.fetch(String(form.getAttribute('action') || '').replace('/post?', '/post-json?'), {
        body: encode(form),
        credentials: 'omit',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        method: 'POST',
      })
    }).then(read).then(function (reply) {
      answer(form, config, reply)
    }).catch(function () {
      answer(form, config, null)
    }).then(function () {
      hold(form, false)
    })
  }
  var focus = function (event) {
    var form = event.target && event.target.form
    var id = form && form.getAttribute('data-nessie-form')
    if (id && configs[id] && window.fetch) prepare(form, configs[id])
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
  document.addEventListener('focusin', focus, true)
})(window, document)
