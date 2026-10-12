# Writing and checking a skill

Start with the request it will serve: the desired result, inputs the agent
needs, the product surface and the decisions where guidance helps. Reuse an
existing skill when the workflow is the same; change it where observed
failures show a specific gap.

## Read what already exists

Use `skills_list` to browse the compact published catalog. Read an applicable
entrypoint with `skill_read`, passing the catalogue entry's `id` as `skillId`
and `path: "SKILL.md"`. Continue that document with its returned `releaseId`,
`versionId` and `nextOffset`. Reads are bounded.

Read a linked resource with its exact bundle-relative path, for example
`references/review-the-mapping.md`, carrying the same `releaseId`. Omit
`versionId` on the first read of a different document; use that document's
returned version and offset for its continuation.
Absolute paths, URLs and traversal paths are not skill resources. These
read tools do not create or publish a skill. Prepare reviewed Markdown for
the platform superuser's **Admin → Advanced → Skills** workflow.

## Structure

Use this entrypoint shape:

```markdown
---
name: prepare-client-import
description: Prepare a reviewed spreadsheet mapping for a Nessie Clients import before client records are created.
---

# Prepare a client import

Confirm the destination and saved source version. Review the proposed mapping
against the live CRM properties before starting an import.
```

Use lowercase letters, digits and hyphens for a short stable name. The
description should distinguish this task from its neighbours. An entrypoint
with one workflow may be self-contained; references are useful when a branch
of the work needs substantial detail. Link them at the decision where they
matter and explain when to read them. Use relative paths within the skill.

Nessie's platform corpus uses Markdown instructions and references. Do not
add scripts, executable assets or instructions that assume a shell merely
because a skill format elsewhere supports them.

## Write for the next agent

Name the actual tools, inputs and result fields that connect the steps.
For UI work, name the owning screen and a doorway that reaches it. Explain
how to check completion and when a retry would duplicate a write. State the
real account, team and approval boundaries where they affect that workflow.

Keep prose plain and direct. Give the result or decision first. Prefer a
short paragraph; use a list for steps and a table only for a useful comparison.
Omit tool inventories, general competence advice and repeated system rules.
An example belongs only when it prevents a likely mistake.

Verify current code, tool responses or observed screens for product claims.
Do not turn a planned feature into a how-to or invent a tool that would make
the guide easier. Record product sources and their review revision in the
maintainer documentation rather than loading a repository manual into every
skill invocation.

Write original guidance. For imported public material, verify that exact
skill's licence, retain required attribution and notices, record its source
revision, and adapt only what the licence permits. Public visibility alone
does not establish reuse permission. Never copy private system prompts or
credentials into a skill.

## Check the result

Read a realistic request using only the description: would it select the
right skill? Read the entrypoint: can it choose the right reference without
loading all of them? Walk one ordinary task and one relevant failure case
through the actual tools or UI. Check that every local reference exists,
that all named capabilities exist, and that the final step verifies the
requested result rather than merely saving a plan.

After a change, revisit affected references and discovery metadata together.
Keep the workflow narrow; a new failure should prompt a specific correction,
not another universal instruction.
