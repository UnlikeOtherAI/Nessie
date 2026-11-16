# Website language verification

`pnpm lint:translations` holds every website language to the British English
catalogs (keys, array lengths, placeholders, markup tags, address slugs), and
`pnpm audit:translations` adds the English-left-behind check.
`pnpm --filter @nessie/web build` prerenders every page in every language and
fails on any component that touches the browser during render;
`NESSIE_PRERENDER_LOCALES=en-gb,ar,ja` limits a local check to a few languages.
See [website localisation](../../standards/website-localisation.md).

Run `pnpm --filter @nessie/web test:e2e:region-badge` locally and headless for
changes to the homepage's hosting-region badge, its regions or its copy; the
region table and first-render rules are in `web/test/hosting-regions.test.ts`
and `web/test/region-badge.test.tsx`. See
[the badge](../../standards/website-localisation.md#hosting-region-badge).

Run `pnpm --filter @nessie/web test:e2e:team-links` locally and headless for
changes to the signed-in team cards or adjacent hero geometry. It checks every
card's pointer targets, hover, click/tap destinations and keyboard navigation
across desktop, tall desktop, tablet and phone viewports. This browser command
never runs in CI. See [homepage team links](../home-team-links/README.md).
