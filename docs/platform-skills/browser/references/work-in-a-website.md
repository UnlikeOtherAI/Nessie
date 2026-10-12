# Working in a website

## Choose a session

Pass `session` explicitly when the task depends on whose account is used.

| Session | Use it for | Login and access boundary |
| --- | --- | --- |
| `personal` | The person's saved logins | Only that person's personal or global agent in their private conversation, in this team. A team agent cannot use it. |
| `team` | Work with accounts deliberately shared with this team | Every agent with Browser access in the team can use these logins. |
| `private` | A site that should receive no saved login | A throwaway browser with no saved logins or retained state. |

Saved logins never cross teams. Tabs keep each participant's work separate;
they do not make the shared login private. Signing out affects others using
that session. A refused session does not authorize switching to another one.

## Open, locate, act, check

1. Call `browser_open` with the HTTPS `url` and chosen `session`.
2. Call `browser_tabs` with `action: "list"` to find your existing tabs. Use a
   returned handle with `action: "select"`; handles survive between runs.
   For a separate page use `action: "open"`, then `browser_act` with
   `action: "navigate"` and its HTTPS `url`.
3. Call `browser_observe`. Read the current URL, title and elements before
   deciding where to act. Request `includeScreenshot` only when layout matters.
4. Use `browser_act` for one action: `navigate`, `click`, `type`, `press` or
   `scroll`. `click` and `type` take a `nodeId` from the latest observation;
   `type` also takes `text`. `press` takes a supported `key`; `scroll` takes
   `deltaY`, negative for up. CSS selectors, coordinates and script execution
   are not part of this interface.
5. Observe again after an action changes the page. Re-find the next element;
   node IDs from the previous page may now identify something else. Check a
   confirmation, saved value or resulting record before claiming success.

If several sessions are open, specify `session` on each call. Use only your
own tab handles from the current list. A new tab or redirect can change which
site receives an action, so check the observed URL before typing or submitting.

## Download and finish

For a link or image, observe it and call `browser_download` with its `nodeId`.
The file is saved for the person you act for in this team; the maximum is
25 MiB. Use the returned attachment with `attachment_read`, or include its
attachment ID in `send_message` when sending the file is part of the request.

Use `browser_tabs` with `action: "close"` to close one of your tabs. Use
`browser_close` with `session` to end your use of that browser; omit `session`
to close every browser this run holds. Report the verified outcome and any
remaining step, rather than narrating clicks.
