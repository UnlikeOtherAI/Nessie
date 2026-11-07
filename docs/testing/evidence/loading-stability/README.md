# Loading stability evidence

These are frames of three screens opened in-app while their API reads are held
150–1300 ms each, as [loading stability](../../loading-stability.md) holds them.
They were taken headless on Windows Maxis against the seeded local team.

- **Before:** `main` at `30b7366722`.
- **After:** branch `t3/diffusion-square-loading-blur` with that `main` merged in.

Desktop is 1280×800 and phone is 390×844. The files are named by screen and
viewport:

- `<before|after>-<screen>-<desktop|phone>.png` is one frame, 1150 ms after
  the screen was opened.
- `…-strip.png` is the same screen at 250, 700, 1150 and 1600 ms, and once
  settled.

The settled screens are identical before and after. Only the way they arrive
changed.
