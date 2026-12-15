# Board connected sources settings

Run `pnpm --filter @nessie/admin test:e2e:board-source-settings` against
the worktree’s Vite server. It uses the real router and HTTP fixtures at desktop and phone widths: no account,
inline GitHub key entry, rejected-key recovery, repository selection and attachment
to the current board without a destination picker. After attachment it verifies
read/write mode and opens the board through its own doorway to check Open,
In Progress and Closed, including the refreshed board-column cache. Use the same `NESSIE_ADMIN_PORT` as the dev server.
Provider credentials are simulated; this does not verify a live GitHub login.
The separate `test:e2e:connected-board-sources` journey covers source mappings
and board watchers.

Connected sources belong to Board settings → Connected sources. Apps selects
a board before handing off to that dialog; Configure’s sync remedies open the
current board’s source. Existing source-health alerts resolve their source id
to its owning board. A source with no board leads to the project’s board list.

GitHub token authentication and no-OAuth registration: export `DATABASE_URL` and
run `pnpm exec turbo run test --filter=@nessie/board-source-github
--filter=@nessie/board-source-providers`. These tests use recorded provider
responses and cover missing/rejected tokens, account identity, throttling,
optional OAuth and independent provider registration.
