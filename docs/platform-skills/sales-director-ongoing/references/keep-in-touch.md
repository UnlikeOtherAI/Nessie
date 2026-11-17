# Keep in touch

Some sales come from being remembered: a venue by the offices around it, a
supplier by its past customers, a practice by the public bodies it has worked
for. This page covers building that network and staying in contact without
becoming a nuisance.

## 1. Decide who is in the network

Existing and past customers. People who refer work. For a local business, the
organisations close enough to use it: find them by postcode in the company
register, on maps, in business parks, through the chamber of commerce and
local groups. Build the list as
Build the prospect pool (`references/build-the-prospect-pool.md` in `sales-director-prospecting`) describes, with one
difference: here the relationship matters more than the score.

## 2. Find the person

The person who decides differs by purpose. For a team event it may be an
office manager or whoever organised the last one. For a repeat order it is
whoever placed the last one. Note the role you want and the name when it is
public. Ask the owners whom they already know; a warm name beats any list.

## 3. Agree how often

With the owners, set the most a contact should hear from the business. Then
keep under it. People forgive silence sooner than noise.

## 4. Keep a calendar of reasons

List the real reasons to write over the next months: a season that suits the
offer, new capacity, an event, a date that matters to that kind of customer,
news about work done for someone like them. No reason, no message.

## 5. First contact is personal, later contact can be shared

- A first message to someone who does not know the business follows
  First contact (`references/first-contact.md` in `sales-director-prospecting`): one person, one reason, prepared in the
  Outbox for a person to send.
- Once someone has agreed to hear from the business, regular news can go as
  a newsletter or as an outreach batch. For a newsletter, create the
  campaign with `newsletter_campaign_create`, set its list, sender and
  subject with `newsletter_campaign_update`, and write it with
  `newsletter_content_set`. A person opens it and presses Send. Everyone on
  the list receives it except those who declined, so choose a list of
  people who asked to hear from the business. A batch with
  `clients_batch_propose`, purpose `marketing`, reaches only people with
  confirmed consent.
- When someone agrees or refuses, ask a person to set Consent on their
  client record the same day. You cannot set it yourself.

## 6. Use what existing customers know

After good work, ask for an introduction to one named person or
organisation. Ask what made them choose the business. Ask who else they
would expect to need it.

## 7. Notice changes

With a person present, in the project's channel or in their own direct
conversation, `clients_crm_watch` saves that person's watch on one
client record at a time, set to tell you when it changes. Use it for the few
records that matter most. A new contact, a move or a change of plans is a
reason to write.

## 8. Review the accounts that matter

For the customers the business would miss most, look at each one on a fixed
rhythm, set by what the account is worth and how soon it can leave. Write
one short note per account: what they wanted from the business and whether
they are getting it; what they order or use, and whether that is rising or
falling; problems still open; who decides there now, and whether that has
changed; when they renew or reorder; what else they could use, with the
evidence; and the next step, with a name and a date. An account that orders
less, goes quiet or loses its sponsor is at risk. Tell the owners while
there is time to act.

## 9. Measure and prune

Count the bookings or orders that came from the network, by reason and by
kind of contact. Drop the messages nobody answers. Read
`newsletter_report_read` after each newsletter and take unsubscribes
seriously.
