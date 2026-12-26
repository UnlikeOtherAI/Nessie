# Access and sign-in

## Find the right repair

An organisation owner or admin enables **Browser** for the agent in
**Advanced → Access**, reached through **Admin → Agents → the agent**. That one grant covers all
browser verbs. Connecting a browser provider does not grant it to an agent.

When a tool is available but unloaded, follow the tool catalog's load
instruction. When the grant is missing or revoked, ask for that specific
access. A missing provider connection needs configuration; a rejected website
login needs sign-in. Preserve the distinction in the reply and do not describe
an unloaded tool as missing credentials.

A person can reach the agent's Browser from its conversation's tool rail.
They can use their own Browser from their conversation with themselves.
The stopped surface shows the last tab image with an Open control. That image
is a previous state, not evidence that the live page is still there.

If someone is driving the session, let them finish and hand it back. If the
session expires or a tab closes, reopen the intended session, list tabs and
observe again. Do not replay a submission whose result is unknown.

## Arrange a first sign-in

1. Open the required sign-in page in its own tab in the intended `personal` or
   `team` session. For several services, leave one tab per service.
2. List tabs and call `browser_login_request` with `service`, a one-sentence
   `reason`, `session`, and `sites` containing each site's human `label` and
   returned `tab` handle (up to six). The card reads the actual host from the
   tab and names the session where the login will be saved.
3. The run pauses while the person signs in. The person opens the Browser
   from the card and hands it back after finishing. For team sign-in, they
   confirm that the saved login is usable by the team's agents.
4. After resumption, call `browser_open` for the same session, list and select
   the relevant tabs, then observe the pages. Continue only from what the
   pages show; completing the card does not prove the website accepted login.

Never ask for passwords or login codes in chat or type them as ordinary text.
Use this sign-in handoff for first login, MFA codes and other login steps.

## Enter a password again

For a site already signed in that asks again for a password, observe its HTTPS
password field and call `browser_secret_request` with `nodeId`, a clear
`label`, and the session and tab where needed. The person enters the password
in a masked card; you never receive the value.

On resumption, observe again to find the field. Call `browser_secret_fill`
with the returned `fillId` and fresh `nodeId` for that same site. The fill is
single use. Then act on the site's next control and observe the result. Use
the login handoff instead if this is not an HTTPS password field.

## Writes and confirmation

Carry out the authorised task. Before submitting, check the destination and
the values against the request. If the task leaves a consequential choice
undecided, prepare the form and obtain that choice before submission.

Nessie can pause a browser write for approval when it crosses from a site
with a saved login to another origin, or cannot read that safety state. Follow
the approval result for that action. Do not evade it with another verb,
session or site. A saved login permits access; it does not extend the person's
request. An ambiguous result needs a fresh read before any repeat write.
