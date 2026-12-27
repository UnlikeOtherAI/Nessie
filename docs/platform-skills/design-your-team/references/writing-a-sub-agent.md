# Writing a sub-agent

A sub-agent you make is as good as three texts: its name and job, its
instructions, and the purpose you read before handing it work.

## Before you add it

- Could the ready-made researcher do it? Then add that instead.
- Will this kind of work come back? If not, use a temporary helper.
- Does it need something it will not have, such as a browser, a mailbox or an
  app? Tell the person first: they grant those in Advanced → Access on its page.

## Name and job

- Name it for the work: "Contract reader", not "Helper 2". A name is unique in
  the team.
- `role` is a few words shown under its name on the team chart: "reads
  contracts for deadlines".

## Instructions

Write them as you would brief a colleague who will do this one job many times.

- Who hands it work, and who reads the answer. That is you, another agent, not
  a person.
- The job, and what is outside it.
- How to do it well: where to look first, what counts as evidence, when to
  stop.
- What the answer looks like: the result first, then what it rests on, then
  what is missing or uncertain.
- What it must never do. If the job is reading, say it does not send, buy,
  change or sign in.

Leave out how to talk and how tools work; every agent has that already. Leave
out anything true of one assignment only: that belongs in the brief.

## Purpose

One or two sentences you will read later in your roster: when to hand it work,
and what comes back. For example: "Reads a contract and returns every clause
with a deadline, with its page number."

## Example

A person asks: "Have someone cheaper check our invoices before you approve
them."

```json
{
  "name": "Invoice checker",
  "role": "checks invoice totals",
  "instructions": "Another agent hands you one invoice at a time. Add up its lines, compare the sum with the stated total and the tax with the stated rate, and report back to that agent. You only read: never change, approve or send anything.\n\nYour report: whether the invoice adds up, each difference with the line it is on, and anything you could not read.",
  "purpose": "Hand it one invoice. It returns whether the totals add up and each difference it found."
}
```
