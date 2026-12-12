import type { Catalogs } from '../i18n/catalog'

export type ContactFormCopy = Catalogs['contact']['form']

const html = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The embed's inline configuration; `<` is escaped so no translation can close the script tag. */
const config = (copy: ContactFormCopy) =>
  JSON.stringify({
    fields: [
      { kind: 'email', label: copy.email, options: [], required: true, tag: 'EMAIL' },
      { kind: 'text', label: copy.firstName, options: [], required: false, tag: 'FNAME' },
      { kind: 'text', label: copy.lastName, options: [], required: false, tag: 'LNAME' },
      { kind: 'textarea', label: copy.message, options: [], required: true, tag: 'MESSAGE' },
      { kind: 'consent', label: copy.marketing, options: [], required: false, tag: 'MARKETING' },
    ],
    id: '5cda4bce-1443-4dde-8f93-a19daeaeb780',
    kind: 'contact',
    limits: { message: 5000, value: 500 },
    successMessage: copy.success,
    words: {
      email: copy.invalidEmail,
      failed: copy.failed,
      required: copy.requiredField,
      tooLong: copy.tooLong,
    },
  }).replace(/</g, '\\u003c')

/**
 * The contact form on nessie.works/contact is Nessie's own embed code, as a
 * customer pastes it into their site: open the form in Clients › Contacts ›
 * Contact forms › Add to your site and press Copy code. Here the code is a
 * template, so the form's title, labels, consent line and messages come from
 * the `contact` catalog in the reader's language; the markup, the form id and
 * the scripts are exactly what Nessie hands out. Nothing else on this site
 * knows about the form; the Contact us page draws what this returns and runs
 * its scripts. The form itself lives in Nessie (nessie.works, the
 * UnlikeOtherAI team), so a change to its fields is made there, copied here
 * and carried into the catalog.
 *
 * `lang` is the BCP 47 tag of the language the page is read in.
 */
export const contactFormEmbed = (copy: ContactFormCopy, lang: string): string => `<!-- Begin Nessie contact form -->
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
#nessie_embed_signup textarea{width:100%;min-height:120px;padding:10px 12px;border:1px solid #cbd2d9;border-radius:8px;background:#fff;color:inherit;font:inherit;resize:vertical}
#nessie_embed_signup textarea:focus{outline:2px solid #0b172a;outline-offset:1px}
#nessie_embed_signup textarea.nessie_inline_error{border-color:#c53030}
#nessie_embed_signup fieldset{margin:0;padding:0;border:0}
#nessie_embed_signup legend{padding:0;font-size:14px;font-weight:600;margin:0 0 6px}
#nessie_embed_signup .nessie-option{display:flex;align-items:flex-start;gap:8px;margin:0 0 6px;font-size:14px;font-weight:400}
#nessie_embed_signup .nessie-option input{width:18px;height:18px;margin:2px 0 0;flex:0 0 auto}
</style>
<div id="nessie_embed_signup" class="nessie-signup nessie-contact nessie-signup--classic" lang="${html(lang)}">
<form action="https://api.nessie.works/api/contact/post?f=5cda4bce-1443-4dde-8f93-a19daeaeb780" method="post" id="nessie-embedded-contact-form" name="nessie-embedded-contact-form" class="validate" data-nessie-form="5cda4bce-1443-4dde-8f93-a19daeaeb780" data-nessie-kind="contact" target="_self" novalidate>
<div id="nessie_embed_signup_scroll">
<h2 class="nessie-title">${html(copy.title)}</h2>
<p class="nessie-description">${html(copy.description)}</p>
<div class="indicates-required"><span class="asterisk">*</span> ${html(copy.required)}</div>
<div class="nessie-field-group" data-nessie-field="EMAIL"><label for="nessie-EMAIL">${html(copy.email)} <span class="asterisk">*</span></label><input type="email" name="EMAIL" class="required email" id="nessie-EMAIL" required value="" autocomplete="email" maxlength="500"></div>
<div class="nessie-field-group" data-nessie-field="FNAME"><label for="nessie-FNAME">${html(copy.firstName)}</label><input type="text" name="FNAME" class="text" id="nessie-FNAME" value="" maxlength="500"></div>
<div class="nessie-field-group" data-nessie-field="LNAME"><label for="nessie-LNAME">${html(copy.lastName)}</label><input type="text" name="LNAME" class="text" id="nessie-LNAME" value="" maxlength="500"></div>
<div class="nessie-field-group" data-nessie-field="MESSAGE"><label for="nessie-MESSAGE">${html(copy.message)} <span class="asterisk">*</span></label><textarea name="MESSAGE" class="required textarea" id="nessie-MESSAGE" required maxlength="5000" rows="5"></textarea></div>
<div class="nessie-field-group" data-nessie-field="MARKETING"><label class="nessie-option" for="nessie-MARKETING"><input type="checkbox" name="MARKETING" id="nessie-MARKETING" value="yes"><span>${html(copy.marketing)}</span></label></div>
<div id="nessie-responses" class="clear">
<div class="response" id="nessie-error-response" style="display:none" role="alert"></div>
<div class="response" id="nessie-success-response" style="display:none" role="status"></div>
</div>
<div aria-hidden="true" style="position:absolute;left:-5000px;"><input type="text" name="b_5cda4bce14434dde8f93a19daeaeb780" tabindex="-1" value="" autocomplete="off"></div>
<div class="clear nessie-actions"><input type="submit" name="send" id="nessie-embedded-send" class="button" value="${html(copy.send)}"></div>
</div>
</form>
</div>
<script src="https://api.nessie.works/api/newsletter/embed.js" async defer></script>
<script>(window.nessieSignup=window.nessieSignup||[]).push(${config(copy)});</script>
</div>
<!-- End Nessie contact form -->`
