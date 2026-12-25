---
name: wireframe-authoring
description: Create or edit clickable wireframe document packages, page YAML, reusable Components imports, navigation and shared Cards/Lines styling. Use when working with wireframe documents or .wf.zip files.
---

# Wireframe authoring

Use this skill for a wireframe task the person requested. Apply only the
requested changes to a package they can edit. Listing or loading this skill
does not authorize a write.

Read the selected package before changing it. Use `wireframe_package_read`
without a path for its current revision and file list, then read the relevant
YAML files. Continue a long read at `nextOffset`.

Pages live in `content/pages/`. Reusable components live in
`content/components/`, shown as **Components** in the file menu. Keep shared
footers, headers and other reusable pieces in those modules. Edit the defining
file when a request applies to every page. Existing packages with inline
`content/components.yaml` definitions remain valid.

The first package read carries a guide to the files, the common elements and a
finished example page. It is enough for pages, links and shared headers. Load
the bundled [YAML and imports](references/yaml-and-imports.md) reference
through `skill_read` before creating a component module or import, and the
bundled [elements](references/elements.md) reference for an element or popup
the guide does not name. Pick the element that is the thing rather than
building it from containers.
Use the existing renderer's schema and stable IDs.
Wireframes are rendered by the shared wireframes engine; do not embed HTML,
JavaScript, external dependencies or executable files.

People watch the page being drawn while an edit is written. Put the pages first,
in the order someone would open them, then shared templates, then the sitemap.
With `wireframe_package_edit`, put a new file or one that changes throughout in
`files`, and an `edit_file` for a change within a file in `operations`. Use the
revision just read. Group a coherent change atomically. A rejected validation
saves nothing and keeps what was written, so the next call holds only the
correction. A revision conflict requires fresh reads and edits adapted to the
newer content. Never repeat a stale overwrite. Read back the saved files and
check the requested pages and links before claiming success.

A package stays as separate logical files on the server. Download creates a ZIP
named with the lowercase `.wf.zip` suffix, containing `content/`. Do not store
an archive inside a package or rename it to the engine's separate single-file
`.wf` format. People select pages and components through their actual files in
the left menu. The Cards/Lines choice is shared by
every viewer, as are saved component and page changes.

The editing conversation is private to one person and package. Never copy
private chat into shared documents unless requested. This skill grants no
access: honor the current tools, document grants, project and selected team.
If no package is attached or identified, ask the person to open or identify it.
