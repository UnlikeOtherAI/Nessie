# First messages in Clients

The Clients inbox header owns New message. Opening an SMS or email account
offers its compose action even with no conversations. The account fixes From;
the full inbox offers the caller's sendable email/SMS accounts. Other providers
retain their existing inbound conversation boundaries.

Email asks for one recipient, subject, words and optional files. SMS asks for
an international mobile number and words. The shared form keeps its draft and
send key in the existing selected-team/account draft store. Success opens the
conversation while retaining its account filter. It never sends on opening.
An SMS recipient with an existing conversation keeps the compose draft and
gets an explicit link to that conversation; the form never implies a text was
sent or takes over someone else's conversation.

First SMS uses the existing SMS send/credit/destination checks. New number
allocations grant their creator the initial manager role. Original allocators
can repair an older omitted grant through fresh human admission; explicit
revocations and another team's scope are preserved. Workers create no human
grants. See [number setup](sms-number-setup.md).

First email uses the reply pipeline's claim, shared-mail SMTP admission and
delivery recovery. Sender fields are derived from the authorized endpoint.
Membership and responder/manager grants are checked again at dispatch. Files
use the existing upload/FileService reader and attachment claim. Replaying a
send key reads the original result; changing its recipient, subject or body
refuses another send. An uncertain SMTP result opens the stored message for
review. A customer's RFC reply adopts that outgoing stream's provider thread
token and stays in the original Clients conversation.

With an exclusive migrated DATABASE_URL exported, run through Turbo:

```sh
pnpm exec turbo run test:comms-start --filter=@nessie/api --concurrency=1
pnpm exec turbo run test:sms --filter=@nessie/api --filter=@nessie/team-admin --concurrency=1
pnpm exec turbo run test --filter=@nessie/schemas --concurrency=1
```

The first-email tests exercise owned file bytes, one SMTP dispatch, same-key
replay, changed-key binding, RFC reply continuity, ordinary email reply
regression, foreign-team/grant refusal and unowned-file refusal before transport.
The SMS gate covers initial grants and original-allocator repair without undoing
revocations. The browser journey runs locally, headless, through
`test:e2e:clients-sms --number-setup-only` on the existing review fixture. Provider
and payment calls are synthetic; live emails and texts require separate explicit
send instructions.
