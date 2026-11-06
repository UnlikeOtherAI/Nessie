import { parseWhatsAppSignupEvent } from '@nessie/schemas'
import { whatsappSignupCopy } from './whatsapp-signup-copy.js'

/** No tenant cookies or provider secrets enter this fixed-origin, capability-bound signup page. */
export const whatsappSignupPage = (nonce: string): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect WhatsApp · Nessie</title><style nonce="${nonce}">
:root{font-family:system-ui,sans-serif;color:#202124;background:#f7f7f8;color-scheme:light}
*{box-sizing:border-box}body{margin:0;padding:32px 20px}main{max-width:440px;margin:7vh auto}
.brand{font-weight:700;font-size:18px}h1{font-size:28px;line-height:1.2;margin:32px 0 12px}
p{line-height:1.6}#number{font-size:20px;font-weight:600;overflow-wrap:anywhere}
button{font:inherit;min-height:48px;width:100%;padding:12px 18px;border:0;border-radius:8px;
background:#1877f2;color:#fff;font-weight:600;cursor:pointer;margin-top:16px}
button:disabled{opacity:.6;cursor:wait}button:focus-visible{outline:3px solid #202124;outline-offset:3px}
#return{background:transparent;color:#202124;border:1px solid #aaa}
#status:empty{margin:0} [hidden]{display:none!important}
</style></head><body><main><div class="brand">Nessie</div><h1 id="title">Connect WhatsApp</h1>
<p id="lead"></p><p id="number"></p><p id="status" role="status" aria-live="polite"></p>
<button id="continue" type="button" hidden></button><button id="return" type="button" hidden></button>
<p id="close-tab" hidden></p>
</main><div id="fb-root"></div>
<script nonce="${nonce}">
(() => {
  'use strict';
  const parseEvent = (${parseWhatsAppSignupEvent.toString()});
  const parameters = new URLSearchParams(location.hash.slice(1));
  const id = parameters.get('id'), handoff = parameters.get('token');
  const returnInHistory = parameters.get('return') === 'history' || history.state?.nessieWhatsAppReturnInHistory === true;
  const copies = ${JSON.stringify(whatsappSignupCopy).replaceAll('<', '\\u003c')};
  const initialLocale = parameters.get('locale');
  const initialCopy = Object.hasOwn(copies, initialLocale) ? copies[initialLocale] : copies['en-GB'];
  history.replaceState({nessieWhatsAppReturnInHistory:returnInHistory}, '', location.pathname);
  const button = document.getElementById('continue'), status = document.getElementById('status');
  let copy = initialCopy, configuration, browserToken, active = false, result = null, code = null;
  let saving = false, loadSdk = null, sdkReady = false, sdkTimeout, attemptTimeout, attempt = 0;
  const returnButton = document.getElementById('return');
  const closeTab = document.getElementById('close-tab');
  const offerReturn = () => { returnButton.textContent = copy.return;
    returnButton.hidden = !returnInHistory || history.length < 2;
    closeTab.textContent = copy.closeTab; closeTab.hidden = !returnButton.hidden; };
  returnButton.addEventListener('click', () => history.back());
  offerReturn();
  document.getElementById('title').textContent = copy.title;
  document.title = copy.title + ' · Nessie';
  const request = async (path, body, token) => {
    const response = await fetch('/api/comms/whatsapp/signup/' + path, {
      method: 'POST', credentials: 'omit', headers: {'Content-Type':'application/json',
        ...(token ? {'Authorization':'Bearer ' + token} : {})}, body: JSON.stringify(body)
    });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error?.code ?? String(response.status));
    return value;
  };
  const ready = (message) => { active = false; clearTimeout(attemptTimeout);
    button.disabled = false; button.hidden = false;
    button.textContent = copy.retry; status.textContent = message; offerReturn(); };
  const save = async () => {
    if (saving || !result || !code) return;
    saving = true; button.disabled = true; status.textContent = copy.connecting;
    try { await request('result', {id, code, wabaId:result.wabaId, phoneNumberId:result.phoneNumberId}, browserToken);
      active = false; clearTimeout(attemptTimeout); result = null; code = null;
      button.hidden = true; document.getElementById('lead').textContent = copy.done; status.textContent = ''; offerReturn();
      if (returnInHistory && history.length > 1) history.back();
    } catch (error) {
      if (error.message === 'SIGNUP_UNAVAILABLE') {
        active = false; clearTimeout(attemptTimeout); button.hidden = true; status.textContent = copy.expired; offerReturn();
      } else {
        if (error.message === 'SIGNUP_NOT_AUTHORIZED' || error.message === 'SIGNUP_BINDING_CONFLICT') {
          result = null; code = null;
        }
        ready(copy.failed);
      }
    }
    finally { saving = false; }
  };
  window.addEventListener('message', event => {
    if (!active || !event.source || event.source === window) return;
    const parsed = parseEvent(event.origin, event.data);
    if (!parsed) return;
    if (parsed.kind === 'finished') { result = parsed; void save(); }
    else ready(parsed.kind === 'cancelled' ? copy.cancelled : copy.failed);
  });
  button.addEventListener('click', () => {
    if (active || saving) return;
    if (result && code) { void save(); return; }
    if (!sdkReady) { if (loadSdk) loadSdk(); return; }
    result = null; code = null; active = true; button.disabled = true; status.textContent = copy.loading;
    const current = ++attempt;
    attemptTimeout = setTimeout(() => { if (active && !saving && current === attempt) ready(copy.failed); }, 600000);
    window.FB.login(response => {
      if (!active || saving || current !== attempt) return;
      const returnedCode = response.authResponse?.code;
      if (typeof returnedCode !== 'string' || !returnedCode) { ready(copy.cancelled); return; }
      code = returnedCode; void save();
    }, {config_id:configuration.configurationId, auth_type:'rerequest', response_type:'code',
      override_default_response_type:true, extras:{setup:{solutionID:configuration.solutionId}}});
  });
  request('exchange', {id, token:handoff}).then(value => {
    configuration = value; browserToken = value.browserToken; copy = value.copy;
    offerReturn();
    document.documentElement.lang = value.locale;
    document.getElementById('title').textContent = copy.title;
    document.getElementById('lead').textContent = copy.lead;
    document.getElementById('number').textContent = value.phoneNumber;
    document.title = copy.title + ' · Nessie';
    window.fbAsyncInit = () => {
      window.FB.init({appId:value.appId, autoLogAppEvents:false, xfbml:false, version:value.graphVersion});
      sdkReady = true; clearTimeout(sdkTimeout);
      button.textContent = copy.continue; button.hidden = false; button.disabled = false; status.textContent = '';
    };
    loadSdk = () => {
      clearTimeout(sdkTimeout); sdkReady = false;
      document.getElementById('nessie-facebook-sdk')?.remove();
      button.disabled = true; status.textContent = copy.loading;
      const sdk = document.createElement('script'); sdk.id = 'nessie-facebook-sdk';
      sdk.src = 'https://connect.facebook.net/en_US/sdk.js'; sdk.async = true; sdk.crossOrigin = 'anonymous';
      sdk.onerror = () => { clearTimeout(sdkTimeout); ready(copy.failed); }; document.head.append(sdk);
      sdkTimeout = setTimeout(() => { if (!sdkReady) ready(copy.failed); }, 15000);
    };
    loadSdk();
  }).catch(() => { status.textContent = copy.expired; offerReturn(); });
})();
</script></body></html>`
