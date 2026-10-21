/**
 * The contact form on nessie.works/contact is Nessie's own embed code, pasted
 * here exactly as a customer pastes it into their site: open the form in
 * Clients › Contacts › Contact forms › Add to your site, press Copy code, and
 * paste the whole thing between the backticks below. Nothing else on this
 * site knows about the form; the Contact us page draws whatever is pasted and
 * runs its scripts.
 *
 * While this is empty the page offers the email address instead: a form that
 * does not exist yet is worse than an address that works. The form itself
 * lives in Nessie (app.nessie.works, the UnlikeOtherAI team), so its title,
 * fields and words are edited there and the next paste brings them here.
 */
export const contactFormEmbed = `<!-- Begin Nessie contact form -->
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
<div id="nessie_embed_signup" class="nessie-signup nessie-contact nessie-signup--classic" lang="en-GB">
<form action="https://api.nessie.works/api/contact/post?f=5cda4bce-1443-4dde-8f93-a19daeaeb780" method="post" id="nessie-embedded-contact-form" name="nessie-embedded-contact-form" class="validate" data-nessie-form="5cda4bce-1443-4dde-8f93-a19daeaeb780" data-nessie-kind="contact" target="_self" novalidate>
<div id="nessie_embed_signup_scroll">
<h2 class="nessie-title">Contact us</h2>
<p class="nessie-description">Tell us how we can help. We will reply by email.</p>
<div class="indicates-required"><span class="asterisk">*</span> indicates required</div>
<div class="nessie-field-group" data-nessie-field="EMAIL"><label for="nessie-EMAIL">Email address <span class="asterisk">*</span></label><input type="email" name="EMAIL" class="required email" id="nessie-EMAIL" required value="" autocomplete="email" maxlength="500"></div>
<div class="nessie-field-group" data-nessie-field="FNAME"><label for="nessie-FNAME">First name</label><input type="text" name="FNAME" class="text" id="nessie-FNAME" value="" maxlength="500"></div>
<div class="nessie-field-group" data-nessie-field="LNAME"><label for="nessie-LNAME">Last name</label><input type="text" name="LNAME" class="text" id="nessie-LNAME" value="" maxlength="500"></div>
<div class="nessie-field-group" data-nessie-field="MESSAGE"><label for="nessie-MESSAGE">Message <span class="asterisk">*</span></label><textarea name="MESSAGE" class="required textarea" id="nessie-MESSAGE" required maxlength="5000" rows="5"></textarea></div>
<div class="nessie-field-group" data-nessie-field="MARKETING"><label class="nessie-option" for="nessie-MARKETING"><input type="checkbox" name="MARKETING" id="nessie-MARKETING" value="yes"><span>Send me news and offers by email. I can unsubscribe at any time.</span></label></div>
<div id="nessie-responses" class="clear">
<div class="response" id="nessie-error-response" style="display:none" role="alert"></div>
<div class="response" id="nessie-success-response" style="display:none" role="status"></div>
</div>
<div aria-hidden="true" style="position:absolute;left:-5000px;"><input type="text" name="b_5cda4bce14434dde8f93a19daeaeb780" tabindex="-1" value="" autocomplete="off"></div>
<div class="clear nessie-actions"><input type="submit" name="send" id="nessie-embedded-send" class="button" value="Send message"></div>
</div>
</form>
</div>
<script src="https://api.nessie.works/api/newsletter/embed.js" async defer></script>
<script>(window.nessieSignup=window.nessieSignup||[]).push({"fields":[{"kind":"email","label":"Email address","options":[],"required":true,"tag":"EMAIL"},{"kind":"text","label":"First name","options":[],"required":false,"tag":"FNAME"},{"kind":"text","label":"Last name","options":[],"required":false,"tag":"LNAME"},{"kind":"textarea","label":"Message","options":[],"required":true,"tag":"MESSAGE"},{"kind":"consent","label":"Send me news and offers by email. I can unsubscribe at any time.","options":[],"required":false,"tag":"MARKETING"}],"id":"5cda4bce-1443-4dde-8f93-a19daeaeb780","kind":"contact","limits":{"message":5000,"value":500},"successMessage":"Thanks! Your message has been sent.","words":{"email":"Please enter a valid email address.","failed":"Your message could not be sent. Please try again in a moment.","required":"This field is required.","tooLong":"This is too long."}});</script>
</div>
<!-- End Nessie contact form -->`
