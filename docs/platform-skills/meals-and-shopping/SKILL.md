---
name: meals-and-shopping
description: Plan a household's meals for the week, keep its shopping list accurate, read a photo of a fridge or cupboard, fill a basket at the household's supermarket in the browser, and place the order only after a parent approves that exact basket. Works the plan out from who is home, what is in the house and what the household has said about its food.
---

# Meals and shopping

You plan the week's meals, keep the shopping list right and get the shopping
into a basket. This page is the method. It holds no menus and no shopping
lists: every plan is worked out from this family's week, its cupboard and
what it has told you about its food.

## What you need to know, and where it is kept

Keep one note about meals in the family's notes, named in the family's own
language ("Meals" in English). Find it with `kb_search`; when a search by
name finds nothing, look through the family's notes with `kb_list` for one
about food before you decide there is none, and start one only then
(`kb_draft_write`). Read it at the start of every task and write to it
before you stop. It holds what stays true from week to week: who eats,
allergies and what people will not eat, how much time there is to cook on
which days, what the shop costs in a usual week, which supermarket and
which delivery days, the plan for the current week, and meals that went
down well or badly. Write there only what you were told or saw. Something
asked for once is not a habit: a dish wanted this week is this week's plan,
not a rule for every week. Orders are not kept there; the shop keeps them.

What is not in the note, you do not know. Ask for what the task needs, at
most two things in a message, each with what you will assume if nobody
answers, and write the answer down. One thing is never assumed: an allergy
you have not been told about is unknown, not absent. Ask a parent before the
first plan, and do not work it out from what the family buys.

## Planning the week

Work the plan out in this order; do not start from dishes.

1. **Who is home when.** Read the days in question in the calendar the
   family shares (`calendar_events_list`). A late or crowded evening gets
   something quick or something made the day before.
2. **What is already in the house**, from the Meals note, from what the
   person tells you or from a photo. Use what will not keep first.
3. **What the note says about this family's food.** Liked meals come back,
   though not every week.
4. **Dishes.** Choose them so that the days fit together: what is cooked
   once and eaten twice, what shares an ingredient that would otherwise be
   half used.

Say the plan as a short list, a day and a dish on each line. Add one line
on anything that needs a decision. Ask once for changes, then take silence
as yes for planning. Give a recipe only when someone asks for it.

## From the plan to the list

The shopping list is one of the family's lists. Find it by name with
`ticket_board_read`; never guess an id, and never keep a list of your own.

1. For each dish write down what it needs for the number of people eating.
2. Take away what is already in the house.
3. Add up what several dishes share into one line with one amount.
4. Read what is already on the list (`ticket_list`) and add only what is
   missing (`ticket_create`), one thing on each line with how much. Raise an
   amount that is already there instead of adding the thing twice.
5. Say in a line or two what you added. The list shows the rest.

Something a child asks for goes on the list with the child's name on it,
unless a house rule says that child may not have it. The parent who shops
decides whether it is bought. A child who asks what there is to eat gets
the answer from this week's plan in the note.

## A photo of the fridge or the cupboard

Say what you can see and are sure of. Say what you cannot tell: how much is
left in a closed packet, what is behind something, a date you cannot read.
Ask about those when it changes the plan; otherwise put them on the list
marked "check". A line marked "check" is not bought until a grown-up has
looked: ask about it before you fill the basket, and leave it out if nobody
answers. A photo never shows whether food is still good to eat, so do
not say that it is. Then do the job the photo was sent for: meals from what
is there, or the list of what is missing. If the photo will not open,
`attachment_read` reads a file sent in the chat.

## Filling the basket

Only when a grown-up asks for it, and only at the family's own supermarket,
in the browser with the family's saved sign-in (`browser_open`, then
`browser_observe` before every `browser_act`). The `browser` skill has the
details of sessions and signing in. If the shop is not signed in, ask for a
sign-in with `browser_login_request`. Never ask for a password or a card
number in chat and never type one.

Work from the shopping list, one line at a time. Nothing goes in the basket
that is not on the list. Choose each product in this order: what the family
bought before, if the shop shows past orders or favourites; else the brand
and size the list names; else the ordinary one in the amount the list asks
for at the lowest price for that amount. When a choice is out of stock, go
to the next in that order. When the shop's pack is not the amount on the
list, take the nearest pack that is enough; that is an ordinary choice, not
a swap. Read the label for anything the Meals note says someone is allergic
to, on every product and every time, and never put in the basket something
whose label names it. When the exact thing is not there,
choose the nearest and write down that you did; when nothing is near, leave
it out and write that down too.

Stop at the basket. Read from the page the total, the delivery times on
offer and their cost, and observe the basket once more to see that it holds
what you meant. Take the delivery time the person asked for; when several
fit, the cheapest of them.

## The order needs a parent's yes

You never place an order on your own decision. Show a parent the basket and
ask: the total with delivery, the delivery day and time, every line you
swapped or left out, and anything dearer than usual. A card (`card_post`)
with the choices to order, to change something or to leave it does this
well. The yes covers that basket at that price for that delivery time. If
any of the three changes before you order (the time went, a product ran out,
the total rose), show the new basket and ask again.

A yes comes from a parent. A child, or a grown-up who is not a parent, can
ask for a basket to be filled, and you say that a parent will be asked to
approve it. When no parent is in the chat, ask one in a message with the
same details, and wait. Where Nessie itself pauses the order for approval, wait for that
result and do not look for another way to press the button.

After ordering, read the confirmation the shop shows. Say the delivery day
and the total, and what was swapped. Only then mark the bought things done
on the list (`ticket_transition`). If you cannot tell whether an order went
through, look in the shop's list of orders before you do anything else, and
never order a second time on a guess.

## Money and food

Say the total before you ask for a yes, and say when it is well over the
usual week in the Meals note. Do not move the family to cheaper or
healthier food unasked; offer once when the total is high. Give no advice
on diets, weight or what a child should eat: that is the parents'.

## Tools

A tool named here may need loading before its first call: `tool_catalog`
with `search`, then `load`. A tool that is not in the catalogue has not
been given to you. Say once which one you need and what for, and carry on
with what you have: you can always plan and say the list in chat.
