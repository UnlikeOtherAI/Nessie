import { createHash } from 'node:crypto'
import type { MetaAppConfig } from '@nessie/comms-meta'
import type { FastifyInstance } from 'fastify'
import { isOriginAllowed } from '../../lib/server-origin-policy.js'
import type { RouteDeps } from '../types.js'

// Meta's SDK runs in this small document on the API origin. The admin holds the signed
// attempt and accepts results only from this frame. Neither the PIN nor a Nessie session enters it.
const frameScript = `(() => {
  const { origin, app, version, config } = document.body.dataset;
  const button = document.querySelector('button');
  let code, number, label, sdkReady = false, done = false, started = false;
  const publish = (value) => parent.postMessage({ type: 'nessie.whatsapp', ...value }, origin);
  const ready = () => { if (sdkReady && label && !started) { button.disabled = false; button.textContent = label; } };
  const finish = () => {
    if (!done && code && number) { done = true; publish({ result: { code, ...number } }); }
  };
  addEventListener('message', event => {
    if (event.source === parent && event.origin === origin && event.data?.type === 'nessie.whatsapp.label') {
      label = String(event.data.label).slice(0, 120); ready(); return;
    }
    if (!started || done || !['https://www.facebook.com','https://web.facebook.com','https://business.facebook.com'].includes(event.origin)) return;
    let info;
    try { info = JSON.parse(event.data); } catch { return; }
    if (info.type !== 'WA_EMBEDDED_SIGNUP') return;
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

export const registerWhatsAppSignupFrame = (app: FastifyInstance, deps: RouteDeps, config: MetaAppConfig | null) => {
  app.get('/api/comms/whatsapp/signup', { config: { public: true } }, async (request, reply) => {
    const origin = (request.query as Record<string, unknown>).origin
    if (typeof origin !== 'string' || !/^https?:\/\/[a-z\d.-]+(?::\d+)?$/i.test(origin) ||
      !isOriginAllowed({ origin, allowedOrigins: deps.allowedCorsOrigins, mode: deps.config.mode,
        teamHostBaseDomain: deps.teamHostBaseDomain })
      || !config || !/^\d+$/.test(config.appId) || !/^\d+$/.test(config.whatsAppLoginConfigId ?? '')
      || !/^v\d+\.\d+$/.test(config.graphVersion)) return reply.code(404).send()
    const digest = createHash('sha256').update(frameScript).digest('base64')
    const policy = [`default-src 'none'`, `script-src 'sha256-${digest}' https://connect.facebook.net`,
      `style-src 'unsafe-inline'`, `frame-src https://www.facebook.com https://web.facebook.com`,
      `connect-src https://www.facebook.com https://graph.facebook.com`, `img-src https://www.facebook.com`,
      `frame-ancestors ${origin}`, `base-uri 'none'`, `form-action 'none'`].join('; ')
    return reply.header('Cache-Control','no-store').header('Referrer-Policy','no-referrer')
      .header('Content-Security-Policy',policy).type('text/html; charset=utf-8').send(
        `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}button{font:600 15px system-ui;background:#1877f2;color:white;border:0;border-radius:8px;padding:0 16px;min-height:44px;cursor:pointer}button:disabled{opacity:.55}</style><body data-origin="${origin}" data-app="${config.appId}" data-version="${config.graphVersion}" data-config="${config.whatsAppLoginConfigId}"><button type="button" disabled></button><script>${frameScript}</script></body>`)
  })
}
