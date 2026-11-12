type Binding = { documentId: string; nonce: string }
type MessageEvent = { data: string; url: string }

/** Origin configuration is an HTTP(S) origin, never a credential-bearing or opaque URL. */
export const nativeHttpOrigin = (value: string): string | null => {
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
      ? url.origin : null
  } catch { return null }
}

const guarded = (origin: string, script: string): string => `(() => {
  if (window.top !== window || location.origin !== ${JSON.stringify(origin)}) return;
  ${script}
})();\ntrue;`

/**
 * Only the top document gets the wrapper. Legacy Android frame messages can
 * report its URL, so URL alone never admits a message. The document id is just
 * a delivery address; the unpredictable nonce comes from the native UUID API.
 */
export const nativeDocumentBootstrap = (adminUrl: string, script: string): string => {
  const origin = nativeHttpOrigin(adminUrl)
  if (!origin) throw new Error('Invalid native admin origin')
  return guarded(origin, `
    if (!window.__nessieDocumentBridge) {
      const native = window.ReactNativeWebView;
      const post = native.postMessage.bind(native);
      const bridge = { documentId: String(Date.now()) + ':' + String(Math.random()), nonce: null };
      const queued = [];
      const send = (payload) => post(JSON.stringify({ type: 'nessie:document-message',
        documentId: bridge.documentId, nonce: bridge.nonce, payload }));
      bridge.ready = () => post(JSON.stringify({ type: 'nessie:document-ready', documentId: bridge.documentId }));
      bridge.bind = (nonce) => {
        bridge.nonce = nonce;
        send({ type: 'nessie:document-bound' });
        while (queued.length) send(queued.shift());
      };
      window.ReactNativeWebView = {
        injectedObjectJson: native.injectedObjectJson?.bind(native),
        postMessage: (text) => {
          let payload; try { payload = JSON.parse(text); } catch { return; }
          if (bridge.nonce) send(payload);
          else if (queued.length < 128) queued.push(payload);
        }
      };
      window.addEventListener('pagehide', () => { bridge.nonce = null; });
      window.__nessieDocumentBridge = bridge;
    }
    window.__nessieDocumentBridge.ready();
    ${script}
  `)
}

/** One boundary for every native action, including cache lifecycle messages. */
export const createNativeDocumentBridge = (
  adminUrl: string,
  nonce: () => string,
  inject: (script: string) => void,
) => {
  const origin = nativeHttpOrigin(adminUrl)
  if (!origin) throw new Error('Invalid native admin origin')
  let binding: Binding | null = null
  let currentNonce = nonce()
  const scriptFor = (target: Binding, script: string): string => guarded(origin, `
    const bridge = window.__nessieDocumentBridge;
    if (!bridge || bridge.documentId !== ${JSON.stringify(target.documentId)}
      || bridge.nonce !== ${JSON.stringify(target.nonce)}) return;
    ${script}
  `)
  return {
    retire: (): void => { binding = null; currentNonce = nonce() },
    send: (script: string): void => { if (binding) inject(scriptFor(binding, script)) },
    // Async replies belong to the requesting document, not whichever one loads next.
    sender: (): ((script: string) => void) => {
      const target = binding
      return (script) => { if (target && binding === target) inject(scriptFor(target, script)) }
    },
    receive: (event: MessageEvent): unknown => {
      if (nativeHttpOrigin(event.url) !== origin) return null
      let parsed: unknown
      try { parsed = JSON.parse(event.data) } catch { return null }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
      const value = parsed as Record<string, unknown>
      if (value.type === 'nessie:document-ready') {
        if (typeof value.documentId !== 'string' || value.documentId.length > 100 || !value.documentId) return null
        if (binding && binding.documentId !== value.documentId) return null
        // Readiness is not authority: a legacy subframe can forge it. Bind only
        // after the top document returns the native nonce, never at this point.
        inject(guarded(origin, `const bridge = window.__nessieDocumentBridge;
          if (bridge?.documentId === ${JSON.stringify(value.documentId)}) bridge.bind(${JSON.stringify(currentNonce)});`))
        return null
      }
      if (value.type !== 'nessie:document-message' || value.nonce !== currentNonce
        || typeof value.documentId !== 'string') return null
      if (!binding) {
        if (!value.payload || typeof value.payload !== 'object' || !('type' in value.payload)
          || value.payload.type !== 'nessie:document-bound') return null
        binding = { documentId: value.documentId, nonce: currentNonce }
      }
      if (value.documentId !== binding.documentId) return null
      return value.payload
    },
  }
}

export type NativeDocumentBridge = ReturnType<typeof createNativeDocumentBridge>
