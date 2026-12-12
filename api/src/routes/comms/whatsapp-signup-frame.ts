import { requestRecord } from '../../lib/request-input.js'
import { createHash } from 'node:crypto'
import type { MetaAppConfig } from '@nessie/comms-meta'
import { nativeConsentCallbackUrl } from '@nessie/schemas/team-interface'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { resolvePublicOrigin } from '../../lib/public-origin.js'
import { isOriginAllowed } from '../../lib/server-origin-policy.js'
import {
  pendingNativeWhatsApp, saveNativeWhatsAppResult, WhatsAppSignupResult,
} from '../../services/comms/whatsapp-native-session.js'
import type { RouteDeps } from '../types.js'

export const WHATSAPP_SIGNUP_PATH = '/api/v1/comms/whatsapp/signup'
const nativeState = z.object({ state: z.string().uuid() }).strict()
const nativeResult = WhatsAppSignupResult.extend(nativeState.shape)
const nativeCallbacks = new Set([nativeConsentCallbackUrl('nessie'), nativeConsentCallbackUrl('family')])

// The browser SDK collects the Meta code and the selected business and phone. The
// signed Nessie attempt, authenticated session and PIN stay with the requesting client.
const signupScript = `(() => {
  const { origin, app, version, config, state, callback } = document.body.dataset;
  const button = document.querySelector('button');
  let code, number, label = state ? button.textContent : null, sdkReady = false, done = false, started = false;
  const returnToApp = (receipt) => {
    const url = new URL(callback);
    url.searchParams.set('state', state);
    if (receipt) url.searchParams.set('receipt', receipt);
    const link = document.querySelector('a');
    link.href = url.href;
    link.hidden = false;
    location.assign(link.href);
  };
  const publish = async (value) => {
    if (!state) { parent.postMessage({ type: 'nessie.whatsapp', ...value }, origin); return; }
    if (value.ready) return;
    if (!value.result) { returnToApp(); return; }
    let receipt;
    try {
      const response = await fetch(location.pathname, {
        method: 'POST', credentials: 'omit', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state, ...value.result }),
      });
      if (response.ok) receipt = (await response.json()).receipt;
    } catch {}
    returnToApp(receipt);
  };
  const ready = () => { if (sdkReady && label && !started) { button.disabled = false; button.textContent = label; } };
  const finish = () => {
    if (!done && code && number) { done = true; publish({ result: { code, ...number } }); }
  };
  addEventListener('message', event => {
    if (!state && event.source === parent && event.origin === origin && event.data?.type === 'nessie.whatsapp.label') {
      label = String(event.data.label).slice(0, 120); ready(); return;
    }
    if (!started || done || !['https://www.facebook.com','https://web.facebook.com','https://business.facebook.com'].includes(event.origin)) return;
    let info;
    try { info = JSON.parse(event.data); } catch { return; }
    if (info?.type !== 'WA_EMBEDDED_SIGNUP') return;
    if (info.event === 'ERROR' || info.event === 'CANCEL') { done = true; publish({ cancelled: true }); return; }
    if (!['FINISH','FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'].includes(info.event)) return;
    if (/^\\d{1,32}$/.test(info.data?.phone_number_id) && /^\\d{1,32}$/.test(info.data?.waba_id)) {
      number = { phoneId: info.data.phone_number_id, businessId: info.data.waba_id }; finish();
    }
  });
  window.fbAsyncInit = () => {
    FB.init({ appId: app, version, xfbml: false, autoLogAppEvents: false, cookie: false });
    sdkReady = true; ready();
  };
  button.onclick = () => {
    if (started) return;
    started = true; button.disabled = true;
    FB.login(reply => {
      if (reply.authResponse?.code) { code = reply.authResponse.code; finish(); }
      else if (!done) { done = true; publish({ cancelled: true }); }
    }, { config_id: config, response_type: 'code', override_default_response_type: true, extras: { setup: {} } });
  };
  publish({ ready: true });
  const sdk = document.createElement('script');
  sdk.src = 'https://connect.facebook.net/en_US/sdk.js'; sdk.crossOrigin = 'anonymous';
  sdk.onerror = () => publish({ failed: true }); document.head.append(sdk);
})();`

const digest = createHash('sha256').update(signupScript).digest('base64')
const signupPolicy = (ancestors: string, native = false) =>
  [`default-src 'none'`, `script-src 'sha256-${digest}' https://connect.facebook.net`,
    `style-src 'unsafe-inline'`, `frame-src https://www.facebook.com https://web.facebook.com`,
    `connect-src ${native ? "'self' " : ''}https://www.facebook.com https://graph.facebook.com`,
    `img-src https://www.facebook.com`, `frame-ancestors ${ancestors}`, `base-uri 'none'`, `form-action 'none'`].join('; ')

const signupPage = (config: MetaAppConfig, target: string, controls: string) =>
  `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0;font:600 15px system-ui}a{margin:0 16px}button{font:inherit;background:#1877f2;color:white;border:0;border-radius:8px;padding:0 16px;min-height:44px;cursor:pointer}button:disabled{opacity:.55}</style>
<body ${target} data-app="${config.appId}" data-version="${config.graphVersion}" data-config="${config.whatsAppLoginConfigId}">
${controls}<script>${signupScript}</script></body>`

const validConfig = (config: MetaAppConfig | null): config is MetaAppConfig =>
  !!config && /^\d+$/.test(config.appId) && /^\d+$/.test(config.whatsAppLoginConfigId ?? '')
  && /^v\d+\.\d+$/.test(config.graphVersion)

export const registerWhatsAppSignupFrame = (app: FastifyInstance, deps: RouteDeps, config: MetaAppConfig | null) => {
  app.get(WHATSAPP_SIGNUP_PATH, { config: { public: true } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
    if (!validConfig(config)) return reply.code(404).send()
    const native = nativeState.safeParse(request.query)
    if (native.success) {
      const { state } = native.data
      const session = await pendingNativeWhatsApp(deps, state)
      if (!session || !nativeCallbacks.has(session.redirectUri)) return reply.code(404).send()
      return reply.header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
        .header('Content-Security-Policy', signupPolicy("'none'", true)).type('text/html; charset=utf-8')
        .send(signupPage(config, `data-state="${state}" data-callback="${session.redirectUri}"`,
          '<title>WhatsApp</title><button type="button" disabled>WhatsApp</button><a hidden>Nessie</a>'))
    }
    const origin = requestRecord.parse(request.query).origin
    if (typeof origin !== 'string' || !/^https?:\/\/[a-z\d.-]+(?::\d+)?$/i.test(origin) ||
      !isOriginAllowed({ origin, allowedOrigins: deps.allowedCorsOrigins, mode: deps.config.mode,
        teamHostBaseDomain: deps.teamHostBaseDomain })) return reply.code(404).send()
    return reply.header('Content-Security-Policy', signupPolicy(origin)).type('text/html; charset=utf-8')
      .send(signupPage(config, `data-origin="${origin}"`, '<button type="button" disabled></button>'))
  })

  app.post(WHATSAPP_SIGNUP_PATH, { config: { public: true }, bodyLimit: 12 * 1024 }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    if (request.headers.origin !== resolvePublicOrigin(request, deps.config)) return reply.code(403).send()
    if (!deps.isJsonContentType(request)) return reply.code(415).send()
    const data = nativeResult.safeParse(request.body)
    if (!data.success || !validConfig(config)) return reply.code(400).send()
    const { state, ...result } = data.data
    const receipt = await saveNativeWhatsAppResult(deps, state, result)
    return receipt ? reply.send({ receipt }) : reply.code(409).send()
  })
}
