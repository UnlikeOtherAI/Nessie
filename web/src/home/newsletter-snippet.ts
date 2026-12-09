import type { Catalogs } from '../i18n/catalog'

/**
 * The signup form on nessie.works is Nessie's own embed code, laid out exactly
 * as the product hands it out to a customer (Clients › Newsletter › Signup
 * forms › Add to your site). Its markup, styles, form address and form id are
 * fixed here; the words — title, description, field label, button and the
 * messages the embed script shows — come from the `newsletter` catalog, so the
 * form speaks the language of the page around it. Nothing else on this site
 * knows about the form; `NewsletterSignup` (newsletter-signup.tsx) draws
 * whatever this returns and runs its scripts.
 *
 * An empty result is not drawn at all: a form that does not exist yet is
 * worse than no form.
 */

/**
 * The form's Cloudflare Turnstile widget (Clients › Newsletter › Settings › Spam
 * protection, then the form's "Managed challenge"). The site key is public by
 * design; the secret stays sealed in Nessie. The form refuses every post that
 * carries no solved check, so this widget and the script below must stay on
 * the page while the form asks for one.
 */
const TURNSTILE_SITE_KEY = '0x4AAAAAAGnUcfqRv7PMXaRk'

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// The config sits inside a <script>, so no `<` may reach the page unescaped.
const toScriptJson = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c')

export const newsletterSignupEmbed = (copy: Catalogs['newsletter'], lang: string): string => `<!-- Begin Nessie signup form -->
<div id="nessie_embed_shell">
<style>
#nessie_embed_signup{box-sizing:border-box;max-width:600px;margin:0;padding:24px;background:#fff;color:#1f2933;font:15px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;border:1px solid #e3e8ee;border-radius:12px}
#nessie_embed_signup *{box-sizing:border-box}
#nessie_embed_signup h2{margin:0 0 6px;font-size:20px;line-height:1.3;font-weight:600}
#nessie_embed_signup .nessie-description{margin:0 0 14px;color:#52606d}
#nessie_embed_signup .indicates-required{text-align:right;font-size:12px;color:#7b8794;margin:0 0 8px}
#nessie_embed_signup .asterisk{color:#c05621}
#nessie_embed_signup .nessie-field-group{margin:0 0 14px}
#nessie_embed_signup label{display:block;font-size:14px;font-weight:600;margin:0 0 6px}
#nessie_embed_signup input[type=text],#nessie_embed_signup input[type=email],#nessie_embed_signup input[type=tel],#nessie_embed_signup select{width:100%;height:44px;padding:0 12px;border:1px solid #cbd2d9;border-radius:8px;background:#fff;color:inherit;font:inherit}
#nessie_embed_signup input:focus,#nessie_embed_signup select:focus{outline:2px solid #0b172a;outline-offset:1px}
#nessie_embed_signup .nessie-help{display:block;margin:4px 0 0;font-size:12px;color:#7b8794}
#nessie_embed_signup input.nessie_inline_error,#nessie_embed_signup select.nessie_inline_error{border-color:#c53030}
#nessie_embed_signup div.nessie_inline_error{margin:6px 0 0;font-size:13px;color:#c53030}
#nessie_embed_signup .response{display:none;margin:0 0 14px;padding:10px 12px;border-radius:8px;font-size:14px}
#nessie_embed_signup #nessie-error-response{background:#fff5f5;color:#9b2c2c}
#nessie_embed_signup #nessie-success-response{background:#f0fff4;color:#276749}
#nessie_embed_signup .button{display:inline-block;height:44px;padding:0 20px;border:0;border-radius:8px;background:#0b172a;color:#fff;font:inherit;font-weight:600;cursor:pointer}
#nessie_embed_signup .button:disabled{opacity:.6;cursor:default}
#nessie_embed_signup .nessie-challenge{margin:0 0 14px}
</style>
<div id="nessie_embed_signup" class="nessie-signup nessie-signup--classic" lang="${escapeHtml(lang)}">
<form action="https://api.nessie.works/api/newsletter/subscribe/post?f=5c0f5bfa-645e-4018-a1d3-f09eb0c0a990" method="post" id="nessie-embedded-subscribe-form" name="nessie-embedded-subscribe-form" class="validate" data-nessie-form="5c0f5bfa-645e-4018-a1d3-f09eb0c0a990" target="_self" novalidate>
<div id="nessie_embed_signup_scroll">
<h2 class="nessie-title">${escapeHtml(copy.title)}</h2>
<p class="nessie-description">${escapeHtml(copy.description)}</p>
<div class="indicates-required"><span class="asterisk">*</span> ${escapeHtml(copy.requiredNote)}</div>
<div class="nessie-field-group" data-nessie-field="EMAIL"><label for="nessie-EMAIL">${escapeHtml(copy.emailLabel)} <span class="asterisk">*</span></label><input type="email" name="EMAIL" class="required email" id="nessie-EMAIL" required value="" autocomplete="email"></div>
<div id="nessie-responses" class="clear">
<div class="response" id="nessie-error-response" style="display:none" role="alert"></div>
<div class="response" id="nessie-success-response" style="display:none" role="status"></div>
</div>
<div aria-hidden="true" style="position:absolute;left:-5000px;"><input type="text" name="b_5c0f5bfa645e4018a1d3f09eb0c0a990" tabindex="-1" value="" autocomplete="off"></div>
<div class="nessie-challenge cf-turnstile" data-sitekey="${TURNSTILE_SITE_KEY}"></div>
<div class="clear nessie-actions"><input type="submit" name="subscribe" id="nessie-embedded-subscribe" class="button" value="${escapeHtml(copy.submit)}"></div>
</div>
</form>
</div>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
<script src="https://api.nessie.works/api/newsletter/embed.js" async defer></script>
<script>(window.nessieSignup=window.nessieSignup||[]).push(${toScriptJson({
  fields: [{ kind: 'email', label: copy.emailLabel, required: true, tag: 'EMAIL' }],
  id: '5c0f5bfa-645e-4018-a1d3-f09eb0c0a990',
  successMessage: copy.success,
  words: { email: copy.errors.email, failed: copy.errors.failed, required: copy.errors.required },
})});</script>
</div>
<!-- End Nessie signup form -->`
