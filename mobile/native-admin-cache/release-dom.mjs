const PENDING_TOKENS = new WeakMap()

const nextToken = (target, slot) => {
  let map = PENDING_TOKENS.get(target)
  if (!map) { map = new Map(); PENDING_TOKENS.set(target, map) }
  const token = (map.get(slot) ?? 0) + 1
  map.set(slot, token)
  return token
}

const isCurrentToken = (target, slot, token) => PENDING_TOKENS.get(target)?.get(slot) === token

const replaceSetter = (prototype, key, apply) => {
  const descriptor = Object.getOwnPropertyDescriptor(prototype, key)
  if (!descriptor?.set || !descriptor.configurable) return
  Object.defineProperty(prototype, key, {
    ...descriptor,
    set(value) { apply.call(this, value, descriptor.set) },
  })
}

/** Resolve static URLs at the DOM boundary; application strings and map keys retain their meaning. */
export const installReleaseDOM = release => {
  const applyValue = (target, slot, key, value, commit) => {
    const token = nextToken(target, slot)
    if (key === 'style') {
      const text = String(value)
      if (release.hasPendingCss?.(text)) {
        void release.ensureCss(text).then(resolved => {
          if (isCurrentToken(target, slot, token)) commit(resolved)
        }).catch(() => undefined)
        return
      }
      commit(release.css(text))
      return
    }
    if (key === 'srcdoc') {
      const text = String(value)
      if (release.hasPendingHtml?.(text)) {
        void release.ensureHtml(text, false).then(resolved => {
          if (isCurrentToken(target, slot, token)) commit(resolved)
        }).catch(() => undefined)
        return
      }
      commit(release.html(text, false))
      return
    }
    if (key !== 'src' && key !== 'href' && key !== 'poster') {
      commit(value)
      return
    }
    const text = String(value)
    if (release.hasPendingAsset?.(text)) {
      void release.ensureAssetURL(text).then(resolved => {
        if (isCurrentToken(target, slot, token)) commit(resolved)
      }).catch(() => undefined)
      return
    }
    commit(release.assetURL(text))
  }

  const setAttribute = Element.prototype.setAttribute
  Element.prototype.setAttribute = function (key, value) {
    const lower = key.toLowerCase()
    applyValue(this, 'attr:' + lower, lower, value, resolved => setAttribute.call(this, key, resolved))
  }
  for (const [name, properties] of Object.entries({
    HTMLImageElement: ['src'], HTMLScriptElement: ['src'], HTMLLinkElement: ['href'],
    HTMLSourceElement: ['src'], HTMLMediaElement: ['src'], HTMLVideoElement: ['poster'],
    HTMLIFrameElement: ['src', 'srcdoc'], HTMLObjectElement: ['data'],
  })) {
    const constructor = globalThis[name]
    if (!constructor) continue
    for (const key of properties) {
      const attrKey = key === 'data' ? 'src' : key
      replaceSetter(constructor.prototype, key, function (value, nativeSet) {
        applyValue(this, 'prop:' + key, attrKey, value, resolved => nativeSet.call(this, resolved))
      })
    }
  }
  const setProperty = CSSStyleDeclaration.prototype.setProperty
  CSSStyleDeclaration.prototype.setProperty = function (key, value, priority) {
    if (typeof value !== 'string') return setProperty.call(this, key, value, priority)
    const token = nextToken(this, 'css:' + key)
    if (release.hasPendingCss?.(value)) {
      void release.ensureCss(value).then(resolved => {
        if (isCurrentToken(this, 'css:' + key, token)) setProperty.call(this, key, resolved, priority)
      }).catch(() => undefined)
      return
    }
    return setProperty.call(this, key, release.css(value), priority)
  }
  for (const key of Object.getOwnPropertyNames(CSSStyleDeclaration.prototype)) {
    replaceSetter(CSSStyleDeclaration.prototype, key, function (value, nativeSet) {
      if (typeof value !== 'string') { nativeSet.call(this, value); return }
      const token = nextToken(this, 'css:' + key)
      if (release.hasPendingCss?.(value)) {
        void release.ensureCss(value).then(resolved => {
          if (isCurrentToken(this, 'css:' + key, token)) nativeSet.call(this, resolved)
        }).catch(() => undefined)
        return
      }
      nativeSet.call(this, release.css(value))
    })
  }
  if (globalThis.Worklet) {
    const addModule = Worklet.prototype.addModule
    Worklet.prototype.addModule = function (url, options) {
      const text = String(url)
      if (release.hasPendingAsset?.(text)) {
        return release.ensureAssetURL(text).then(resolved => addModule.call(this, resolved, options))
      }
      return addModule.call(this, release.assetURL(text), options)
    }
  }
}
