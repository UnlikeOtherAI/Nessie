# nessie.works intake

The public site's three ways in belong to the UnlikeOtherAI team. The home
page's newsletter section uses the team's **Nessie newsletter** signup form;
`/contact` uses **Nessie website enquiries**; and the support bubble uses the
**Nessie website** Clients chat channel. The footer and invitation buttons
lead to `/contact`. The contact page also keeps `hello@nessie.works` as a
direct email link.

The two generated embed snippets are kept in `web/src/home/newsletter-snippet.ts`
and `web/src/home/contact-snippet.ts`. The public chat channel's key is in
`web/.env.production`. A change to either form's words, fields or style in
Clients needs its updated **Add to your site → Copy code** snippet pasted into
the matching source file and a site deployment. The chat key is public widget
configuration, not an operator credential.

## Production routing

| Entry point | Form or channel | Destination |
| --- | --- | --- |
| Home page newsletter | Nessie newsletter | Its own list, **Nessie newsletter**; confirmation from `hello@nessie.works`; membership follows the confirmation link. |
| `/contact` | Nessie website enquiries | Its own consent-required list, **Nessie website enquiries**; messages under Contact forms and a notice to `hello@nessie.works`; marketing requires its separate optional confirmation. |
| Support bubble | Nessie website | Clients Inbox, Websites channel; Ondrej Rafaj is the human responder. |

The UnlikeOtherAI team's DeepCRM customer authority maps the standard `person`
object's email identity to `emails`. DeepCRM's subject-attested consent call
sets that scalar or multi-value attribute from its `email` argument. The site
contact form asks for email, first and last name, a message, and optional
marketing consent. It has no phone field; DeepCRM's public subject call accepts
only the primary name beside the email when it creates a person.

## Live check

Use an address in a mailbox the team controls. From a fresh public page,
submit the newsletter form and check that its signup is pending and absent
from the list. Press the confirmation link in the received email; check the
signup is in the list and the CRM records confirmed consent. Submit `/contact`
without ticking marketing; check the message, consent-required list membership,
and notice in `hello@nessie.works`. The contact must not gain marketing
consent. Check that both the contact form and chat appear under Clients →
Channels → Websites. Send a visitor chat message, reply as a human in Clients
Inbox, and check the visitor sees the reply. Run the rendered home and contact
pages in a headless browser at desktop and phone widths before merging the site
change, then repeat the intake check against the deployed site.
