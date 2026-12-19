---
name: diagnosing-bugs
description: Diagnose hard or flaky software bugs systematically by establishing a fast red reproduction before forming hypotheses, isolating root cause, and keeping a regression test.
---

# Diagnosing bugs

1. **Red loop first:** Establish a fast, deterministic command or test that reproduces the failure before editing production code.
2. **Minimize:** Shrink the reproducer to the smallest failing input or test case.
3. **Hypothesize and discriminate:** List 2–4 falsifiable root-cause hypotheses and run targeted checks or logs to rule them in or out rather than guessing patches.
4. **Fix at the root:** Apply the minimal root fix, confirm the regression test turns green, remove temporary debug instrumentation, and run the affected suite.
