-- An agent's sign-in request now names the browser session the login belongs
-- in, and the person signs in there through their own direct browser. The
-- run-bound temporary personal access it replaces is removed. Spec:
-- docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md, step 6.
-- Greenfield: no grant needs to survive.
DROP TABLE "browser_personal_access_grants";
DROP TYPE "BrowserPersonalAccessGrantStatus";
