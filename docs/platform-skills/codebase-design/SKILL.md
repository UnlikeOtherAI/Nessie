---
name: codebase-design
description: Shared deep-module design vocabulary (depth, interfaces, seams, locality, deletion test) for engineering specs, architecture reviews, and refactoring proposals.
---

# Codebase design principles

Use these criteria when drafting specs, reviewing architecture, or proposing refactors:
- **Deep modules over shallow wrappers:** Prefer fewer cohesive modules with small interfaces that hide real complexity over pass-through layers.
- **Test at durable seams:** Design boundaries where behavior can be verified through public contracts without mocking internal collaborators.
- **Keep related logic local:** Co-locate code that changes together; split oversized files along domain responsibilities, never into generic helper dumps.
- **Apply the deletion test:** Before adding an abstraction, config flag, or fallback, ask what breaks if it is omitted; remove anything speculative.
- **Fix root causes:** Never layer workarounds on top of broken invariants.
