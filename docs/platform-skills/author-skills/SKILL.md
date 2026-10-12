---
name: author-skills
description: Create or improve reusable Nessie skill instructions with a short discoverable entrypoint and focused reference files.
---

# Author skills

Package a repeatable workflow that changes how an agent performs a real task.
Give it a concise name and a description saying when to use it. Put the
essential decisions and reference links in `SKILL.md`; move conditional
procedures into small Markdown files under `references/`.

Read [Writing and checking a skill](references/writing-and-checking.md) for
the format, useful content and a review method. Prepare the Markdown for the
requested workflow. A human platform superuser manages and publishes the
platform library through **Admin → Advanced → Skills**; the runtime tools
read published skills and do not write them. Skill instructions do not grant
tools, access, credentials or permission to publish.
