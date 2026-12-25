# YAML and imports

The YAML and imports below describe declarative UI data inside the selected
package. They do not load agent instructions or executable code, and they
cannot fetch remote resources.

Every document has `documentType`, `specVersion: "1.1"`, and its own `id`.
Read the existing manifest, sitemap, templates and relevant page before editing.

- `content/manifest.yaml`: `documentType: manifest`; `manifest` contains
  `projectId`, `name` and `schemaVersion: "1.1"`.
- `content/sitemap.yaml`: `documentType: sitemap`; `routes` contains records
  such as `{id: home, path: /, page: home}`. Page IDs must match page documents.
- `content/templates.yaml`: `documentType: templates`; `templates` maps IDs
  to layouts and `regions`. A region has `id` and `kind: slot` or `persistent`.
  Persistent regions contain `children`; pages fill slots by `slotId`.
- `content/pages/home.yaml`: `documentType: page`, `id: home`; `page` contains
  `template: main`, `viewport: {device: web}` and `slots` such as
  `[{slotId: body, content: [nodes]}]`. Every page ID is unique. A phone page
  needs both parts of `viewport: {device: mobile, orientation: portrait}`.

A node has a stable `id`, `component`, `props` and optional `children`/`layout`.
Headings use `props: {text: Title, level: 1}`, text/paragraph use `props.text`,
and buttons use `props.label`. Layouts include `{type: stack, gap: 16,
padding: 24}` and `{type: row, gap: 12}`. A clickable navigation node uses:

```yaml
id: about_link
component: button
props:
  label: About
interaction:
  - type: navigation
    targetRoute: about
```

`targetRoute` is the **sitemap route ID**, not a filename or URL.

### Table links

Use `kind: link` on the column and give the cell a nonempty text label and a
sitemap route ID. Both keyed and positional rows support this cell shape.

```yaml
id: orders
component: table
props:
  columns:
    - {key: name, label: Order, kind: link}
  rows:
    - name: {text: Order 125, route: order_detail}
```

Existing keyed rows can use `{name: Order 125, _links: {name: order_detail}}`.
Prefer the cell object for new edits. Routes resolve within the package or to
an accessible sibling wireframe in the same folder. Use unique route IDs
across sibling packages. An unresolved route displays its label without a
link. Plain strings without a route stay decorative. Whole-row navigation,
Markdown links, HTML and raw URLs are unsupported in table cells.

To verify a change, open the wireframe in Documents, select the source page,
activate the cell link and check the destination page and browser Back. A
package read can confirm the saved cell and sitemap mapping. A browser check
is needed to confirm that the link actually opens that page.

## Reusable Components

Create `content/components/footer.yaml`:

```yaml
documentType: components
specVersion: "1.1"
id: footer_components
components:
  footer:
    root:
      id: footer_text
      component: text
      props:
        text: Shared footer
```

Import it from `content/components.yaml` to make it available to every page:

```yaml
documentType: components
specVersion: "1.1"
id: components
imports:
  shared: components/footer.yaml
components: {}
```

Use `{id: shared_footer, use: shared.footer}` in a template's persistent
region or a page slot. Each instance needs its own stable node ID.

Imports may also be declared at the top level of a page or templates document.
Their paths are relative to that importing file: a page in `content/pages/`
uses `../components/footer.yaml`. An imported module may import another module;
references keep their namespace, such as `shared.copy.caption`. Namespaces are
local to the importing document. Aliases start with a lowercase letter and use
lowercase letters, digits or underscores. Do not reuse an alias for conflicting
components in the root, templates and the same page.

Only `documentType: components` files can be imported. Imports stay within the
package's `content/` tree; absolute paths, URLs, missing modules, import cycles,
component cycles and conflicting qualified definitions are rejected. Creating
or deleting a module and updating all its imports belongs in one atomic edit.
Do not delete a module while another file still imports it. Preserve unrelated
files. A shared module edit must appear on every page using it without changing
each page's YAML.

The file menu previews pages and individual component modules with the same
engine. Manifest, sitemap, template and empty component index files show their
source. Verify both affected pages and component previews when changing imports.
