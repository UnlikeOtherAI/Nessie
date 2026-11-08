const replaceSetter = (prototype, key, convert) => {
  const descriptor = Object.getOwnPropertyDescriptor(prototype, key)
  if (!descriptor?.set || !descriptor.configurable) return
  Object.defineProperty(prototype, key, {...descriptor,
    set(value) { descriptor.set.call(this, convert.call(this, value)) }})
}

/** Resolve static URLs at the DOM boundary; application strings and map keys retain their meaning. */
export const installReleaseDOM = release => {
  const map = function (key, value) {
    if (key === 'style') return release.css(String(value))
    if (key === 'srcdoc') return release.html(String(value), false)
    if (key === 'type' && this.tagName === 'SCRIPT' && value === 'module') return release.moduleType
    if (key === 'rel' && this.tagName === 'LINK' && value === 'modulepreload') return release.moduleType === 'module' ? 'modulepreload' : 'modulepreload-shim'
    if (key !== 'src' && key !== 'href' && key !== 'poster') return value
    if (this.tagName === 'SCRIPT' && this.type === 'module-shim'
      || this.tagName === 'LINK' && this.rel === 'modulepreload-shim') return value
    return release.assetURL(String(value))
  }
  const setAttribute = Element.prototype.setAttribute
  Element.prototype.setAttribute = function (key, value) {
    return setAttribute.call(this, key, map.call(this, key.toLowerCase(), value))
  }
  for (const [name, properties] of Object.entries({
    HTMLImageElement:['src'], HTMLScriptElement:['src','type'], HTMLLinkElement:['href','rel'],
    HTMLSourceElement:['src'], HTMLMediaElement:['src'], HTMLVideoElement:['poster'],
    HTMLIFrameElement:['src','srcdoc'], HTMLObjectElement:['data'],
  })) {
    const constructor = globalThis[name]
    if (!constructor) continue
    for (const key of properties) replaceSetter(constructor.prototype, key, function (value) {
      return map.call(this, key === 'data' ? 'src' : key, value)
    })
  }
  const setProperty = CSSStyleDeclaration.prototype.setProperty
  CSSStyleDeclaration.prototype.setProperty = function (key, value, priority) {
    return setProperty.call(this, key, typeof value === 'string' ? release.css(value) : value, priority)
  }
  for (const key of Object.getOwnPropertyNames(CSSStyleDeclaration.prototype)) {
    replaceSetter(CSSStyleDeclaration.prototype, key, value => typeof value === 'string' ? release.css(value) : value)
  }
  if (globalThis.Worklet) {
    const addModule = Worklet.prototype.addModule
    Worklet.prototype.addModule = function (url, options) { return addModule.call(this, release.assetURL(String(url)), options) }
  }
}
