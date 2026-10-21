/**
 * The signup form on nessie.works is Nessie's own embed code, pasted here
 * exactly as a customer pastes it into their site: open the form in Clients ›
 * Newsletter › Signup forms › Add to your site, press Copy code, and paste the
 * whole thing between the backticks below. Nothing else on this site knows
 * about the form; `NewsletterSignup` (newsletter-signup.tsx) draws whatever is
 * pasted and runs its scripts.
 *
 * While this is empty the section is not drawn at all: a form that does not
 * exist yet is worse than no form. The form itself lives in Nessie
 * (app.nessie.works, the Nessie team's own list), so its title, fields and
 * words are edited there and the next paste brings them here.
 */
export const newsletterSignupEmbed = `<!-- Begin Nessie signup form -->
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
<div id="nessie_embed_signup" class="nessie-signup nessie-signup--classic" lang="en-GB">
<form action="https://api.nessie.works/api/newsletter/subscribe/post?f=5c0f5bfa-645e-4018-a1d3-f09eb0c0a990" method="post" id="nessie-embedded-subscribe-form" name="nessie-embedded-subscribe-form" class="validate" data-nessie-form="5c0f5bfa-645e-4018-a1d3-f09eb0c0a990" target="_self" novalidate>
<div id="nessie_embed_signup_scroll">
<h2 class="nessie-title">Get Nessie updates</h2>
<p class="nessie-description">Product news and updates from Nessie.</p>
<div class="indicates-required"><span class="asterisk">*</span> indicates required</div>
<div class="nessie-field-group" data-nessie-field="EMAIL"><label for="nessie-EMAIL">Email address <span class="asterisk">*</span></label><input type="email" name="EMAIL" class="required email" id="nessie-EMAIL" required value="" autocomplete="email"></div>
<div id="nessie-responses" class="clear">
<div class="response" id="nessie-error-response" style="display:none" role="alert"></div>
<div class="response" id="nessie-success-response" style="display:none" role="status"></div>
</div>
<div aria-hidden="true" style="position:absolute;left:-5000px;"><input type="text" name="b_5c0f5bfa645e4018a1d3f09eb0c0a990" tabindex="-1" value="" autocomplete="off"></div>
<div class="clear nessie-actions"><input type="submit" name="subscribe" id="nessie-embedded-subscribe" class="button" value="Subscribe to newsletter"></div>
</div>
</form>
</div>
<script src="https://api.nessie.works/api/newsletter/embed.js" async defer></script>
<script>(window.nessieSignup=window.nessieSignup||[]).push({"fields":[{"kind":"email","label":"Email address","required":true,"tag":"EMAIL"}],"id":"5c0f5bfa-645e-4018-a1d3-f09eb0c0a990","successMessage":"Almost finished. We have sent you an email – please confirm your address by pressing the link in it.","words":{"email":"Please enter a valid email address.","failed":"Something went wrong. Please try again.","required":"This field is required."}});</script>
</div>
<!-- End Nessie signup form -->`
