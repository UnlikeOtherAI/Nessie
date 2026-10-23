# Tenant sign-in cooldown recovery

Actual Vite admin, headless Chromium on Maxis. Desktop: 1280 × 900; phone: 390 × 844.

Before source: `3b5b0a2fcb`. After source: `3d265efa99`.
The API fixture holds two HttpOnly account cookies and injects bearer/slot storage only at the canonical origin. The tenant starts signed out. First redemption receives 429 with a five-second Retry-After; that proof is refused on reuse, while a newly issued proof succeeds. Before captures advance the browser clock through the old 600-second fallback; after captures use real elapsed time and assert no attempt before five seconds.

For each device the images follow entry → handoff wait → result. Before returns to Sign in. After obtains a new proof at the canonical origin and opens Channels. No proof or credential appears in the images.
