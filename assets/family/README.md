# Nessie Family artwork

Created on Minis on 17 November 2026 with the native `image_gen.imagegen` tool. This folder contains product artwork, not screenshots. The Family app variant and public app icons use the stacked logo described below.

## Style

Use soft watercolour and coloured-pencil texture, cream bellies, darker spots and large friendly eyes. Keep the long neck, rounded body, curled tail and exactly two flippers, with one large accessory per character. Face slightly right and keep the whole body visible on transparent space so the silhouette reads at 40 px. This follows the Little Nessies researcher and sales-director references, with fewer fine details, simpler poses and larger accessories for children aged eight and older.

## Files and use

- `helpers/`: nine 1024 × 1024 lossless WebP masters and 512/128 WebPs.
- `avatars/`: twelve 1024 × 1024 lossless WebP masters and 512/128 WebPs.
- `logo/`: a 1024-square transparent mark and stacked logo, 1024-pixel-wide light/dark lossless WebP lockups, 16/32/48 lossless WebP favicon sources and multi-resolution ICO, 192/512 lossless WebP app-icon sources, a 512 maskable icon and a 180 apple-touch icon.
- `files.csv`: every image path, exact byte size, dimensions, alpha extrema, transparent-pixel count and SHA-256. Includes both public-copy trees.

Public images live under `web/public/media/family/` and `admin/public/family/`, with the same helper/avatar/logo subfolders. Both public trees carry the two WebP portrait sizes and WebP logos and PNG/ICO icon exports; the website also carries two small WebP lockups. Use 128 for small identities and 512 for cards or larger portraits; lossless WebP character masters stay only in assets.

## Website artwork and master storage

The public family landing and sign-up pages use the approved portraits through
`web/src/family/helper.tsx`. All current placements are at most 104 CSS pixels,
so they use the existing 128-square WebPs. Hero portraits load eagerly; other
portraits load lazily. Named portraits have empty alt text; other portraits use
the helper's localised name. The shared header and footer use 288 × 96 light/dark
logo derivatives at 144 × 48 CSS pixels, including on sign-up.

On Minis, all 32 PNGs in this folder were converted with libvips WebP
`lossless=true, exact=true, effort=6`. Before deleting each original, Sharp decoded
both files to RGBA and compared every byte, including RGB beneath zero alpha.
`conversion.json` records dimensions, original and converted sizes and decoded
RGBA SHA-256 values. The folder was 19,772,316 bytes before conversion and
11,121,912 bytes immediately after, before this report and inventory refresh.
Existing lossy WebP derivatives stay unchanged. The ICO stays multi-resolution;
WebP cannot preserve its embedded 16/32/48 images as an icon container. Public
PNG/ICO icon exports keep their format contracts for app icons and favicons.
The unbound mark and horizontal lockups in both public trees use the smaller
lossless WebP masters after the same full RGBA comparison; their inventory and
plan references are updated. The website adds two small lockup sizes.

No install, build, suite or browser flow ran on Minis for this change. Verify on
Maxis with the family build and headless journey described in the website plan.

## Generation settings and references

Every native call used `transparent_background: true`. Model, seed, quality and output size are not exposed by this tool; they were left at native defaults, and exact pixel-identical regeneration is not promised. There was one call per character or logo variant; no sprite-sheet generation or API/CLI fallback was used.

The initial Nessie call had no image input. Its style was informed by visual inspection of `little-nessies-researcher.webp` and `little-nessies-sales-director.webp` from `t3/team-agent-portrait-styles`; those references were extracted outside the repository. Every other character used the generated Nessie as its sole image reference, except the corrected avatar-10, which additionally used avatar-11 for the two-flipper holding pose. The mark used `web/public/nessie-logo.png`; the approved light lockup used the generated mark.

## Export settings

Characters: Lanczos resize to 940 × 940, then 42 transparent pixels on every side, giving 1024-square masters with clear outer edges. The original PNG export used compression level 9; the 512/128 WebP derivatives use quality 82, alphaQuality 100 and effort 6, resized to 512 or 128. Public copies are byte-identical to these exports. The native tool's original alpha is retained, with no colour-key background removal.

Logo masters: fit inside 1024 × 1024, preserving aspect ratio. The 16/32/48 favicons retain the approved mark alone; favicon.ico contains those PNG payloads. App icons now use the stacked export below. The dark lockup is an alternate-colour export of the approved light master: preserve its exact alpha and set the lettering pixels right of 24% canvas width to white. This fixes the native recolour attempts' stray edge pixels without changing spacing or letter shapes.

## Stacked Family app logo

Updated on Minis on 17 November 2026: the approved N above the single word **Family**, centred and black (#000000). The lettering is extracted directly from `logo/lockup-light.webp`, not approximated with an installed font or redrawn. It remains readable at 180 and 120 px; 60 px was also inspected. The approved mark and both horizontal lockup masters remain unchanged.

To reproduce from the repository root with the existing workspace Sharp dependency:

```powershell
node assets/family/export-stacked.cjs
```

The script crops the word from x=620 onward in the light lockup, recolours RGB to black while preserving its alpha, and resizes with Lanczos. Crop bounds use alpha greater than 8 plus four pixels of padding to exclude isolated near-invisible model residue. All source pixels inside each crop remain unchanged before resizing; the N is only cropped and uniformly scaled, with no repainting. The N crop is 560 px wide, the word 530 px wide, with a 44 px gap; their 560 × 823 group is centred on a transparent 1024-square master (`logo/stacked.webp`).

`mobile/assets/family/icon.png` uses that composition on opaque paper (#fff7ec). `adaptive-icon.png` fits the group to 620 px tall, wholly inside the central 61% of a transparent 1024-square canvas. `splash-mark.png` has identical decoded pixels to the transparent stacked master; `mobile/variants/family.js` uses `splashImageWidth: 180` so Family remains clear on the splash. No other variant setting changed.

The 192/512 app icons and 180 apple-touch icon are opaque paper exports of the app icon. The 512 maskable icon uses the smaller adaptive composition on opaque paper. The decoded pixels are identical across `assets/family/logo/`, `web/public/media/family/logo/` and `admin/public/family/logo/`. Favicons and horizontal lockups are unchanged. The inventory now includes the mobile exports as well as the new stacked master.

Contact sheets are written outside Git to `%LOCALAPPDATA%/Temp/family-logo/`: `icons-light.png` and `icons-dark.png` compare the plain N on the left with Family on the right, at actual sizes 1024, 180, 120 and 60 px from top to bottom; `android-masks.png` shows circle and rounded-square masks; `splash-phone.png` shows a 390 × 844 paper phone canvas with the splash image at 180 px. The lettering reuse is crisp enough, so no image-generation redraw was needed. Visual review and alpha inspection ran on Minis; no build, install or test suite ran. This verifies the exported artwork, not an installed app's OS rendering.

## Review and corrections

Reviewed all characters side by side against white and navy, including 40-pixel samples, and inspected the logo variants and favicons on both backgrounds. Checked each output's alpha channel, dimensions, byte size and public-copy hashes. The helper colours/accessories match `web/src/family/helper.tsx`; no characters contain text or watermarks, and no body parts are cropped.

Avatar-10 was regenerated once because the initial paintbrush pose had a third flipper. Three dark-lockup corrections were tried after the first dark version: white, pale blue and vivid blue lettering all introduced rough alpha edges; all were rejected in favour of the exact-alpha colour export described above. Helpers and the other eleven avatars were not regenerated. No application build, dependency install, test suite or browser flow ran: this change only supplies artwork, and visual review uses the contact sheets outside Git.

Final review sheets on Minis: `C:\\Users\\ondre\\AppData\\Local\\Temp\\family-images\\{helpers,avatars,logo}-{white,dark}.png`.

## Exact accepted prompts

### helpers/nessie.webp

References: none. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Subject: Nessie, saturated mint emerald green #06bc90, no accessory. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### helpers/digit.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, facial expression, pose and scale. Subject: digit, royal blue #0266fa body, wearing only round dark-rimmed glasses. Make the accessory large and unmistakable. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### helpers/lingo.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, facial expression, pose and scale. Subject: lingo, pink #ff2e8b body, wearing only a dark navy French beret. Make the accessory large and unmistakable. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### helpers/atom.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, facial expression, pose and scale. Subject: atom, cyan #12b5cb body, wearing only clear oversized lab safety goggles with a visible head strap. Make the accessory large and unmistakable. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### helpers/sage.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, facial expression, pose and scale. Subject: sage, warm brown #a8643a body, wearing only a dark navy scholar's mortarboard cap with tassel. Make the accessory large and unmistakable. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### helpers/coach.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, expression, pose and scale. Subject: coach, orange #ff8a3d body, wearing only a silver sports whistle on a dark cord around the neck. Accessory must be large and unmistakable. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### helpers/basil.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, expression, pose and scale. Subject: basil, yellow #fcc503 body, wearing only a tall white chef's hat with a clearly defined band. Accessory must be large and unmistakable. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### helpers/tick.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, expression, pose and scale. Subject: tick, violet #7c5cff body, wearing only dark navy over-ear headphones. Accessory must be large and unmistakable. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### helpers/clip.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, expression, pose and scale. Subject: clip, cool grey #8a94a6 body, wearing only a white bow tie edged in dark navy. Accessory must be large and unmistakable. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### avatars/avatar-01.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), teal body, with only a red baseball cap. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### avatars/avatar-02.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), coral red body, with only a blue knitted scarf. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### avatars/avatar-03.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), lavender body, with only one large yellow flower beside the head. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### avatars/avatar-04.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), lime green body, with only pink star-shaped glasses. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### avatars/avatar-05.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), sky blue body, with only a small golden crown. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### avatars/avatar-06.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), rose pink body, with only a cream bobble hat. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### avatars/avatar-07.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), ochre gold body, with only a red bandana around the neck. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### avatars/avatar-08.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), turquoise body, with only a purple backpack with visible straps. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### avatars/avatar-09.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), indigo blue body, with only holding one black-and-white football between the two flippers. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### avatars/avatar-10.webp

References: Nessie and avatar-11. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), peach orange body, with only holding one large paintbrush in one flipper. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background. Anatomy correction: use the second input (book-holder) as the EXACT two-flipper pose. Replace only its book with one large paintbrush with clearly separated tan bristles dabbed in blue paint, and change its body to peach-orange. Both flippers are raised to hold that brush. NO flippers or feet resting on the ground: exactly two visible flippers total, both holding the brush. Keep complete curled tail and full body.
```

### avatars/avatar-11.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), plum violet body, with only holding one closed blue book with an entirely blank cover. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### avatars/avatar-12.webp

References: Nessie. Settings: `transparent_background: true`.

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), mint green body, with only a coral hair bow on top of the head. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### logo/mark.webp

Reference: work logo PNG. Settings: `transparent_background: true`.

```text
Use case: logo-brand. Create the Nessie Family brand MARK ONLY, no lettering, on a transparent square. Reference image is the Nessie work logo: preserve its immediately recognizable capital N geometry with two rounded upright pillars and diagonal joining stroke, and geometric colour partitions. Make the silhouette slightly softer and rounder, friendly for families with children eight and older, professional and simple enough to read at 16px. Palette precisely green #06bc90 and #3ff0b2, blue #03a9ff and #0266fa, yellow #fcc503, pink #ff2e8b. Flat solid fills, no texture, no shading, no border, no surrounding tile. ONE coherent multicolour rounded N, not letters NF, no mascots or extra symbols. Center with 12% transparent margin. Actual transparent alpha, 1024 square.
```

### logo/lockup-light.webp

Reference: generated Family mark. Settings: `transparent_background: true`.

```text
Use case: logo-brand. Create a horizontal Nessie Family logo lockup on a truly transparent canvas, wide aspect ratio about 3.8:1. Input is the approved Family N mark: reproduce that mark exactly on the left, complete, with its green, blue, yellow and pink partitions. To the right place the exact words "Nessie Family" on ONE horizontal baseline, spelled N e s s i e [space] F a m i l y. Typeface: friendly rounded bold humanist sans serif, clean professional legible lettering, not childish handwriting. Text colour very dark navy #0b172a for use on light backgrounds. Balanced optical alignment, generous gap between symbol and wordmark. Tight useful composition with 8% clear margin around. No other words, no tagline, no extra symbols, no tile, no background, no watermark. All outside the artwork genuinely alpha transparent.
```

### logo/lockup-dark.webp and icons

Derived from the accepted light lockup and mark using the export settings above; no additional generative prompt.

## Rejected prompts

### Initial avatar-10 (extra flipper)

```text
Use case: illustration-story. Asset: Nessie Family helper portrait, 1024 square transparent PNG. Create ONE full-body friendly little loch monster for children aged eight and adults: long curved neck, small round head, rounded pear body, curling tail, two small flippers, large kind dark eyes, small smile. Facing slightly right, centred with 10% clear margin all around, complete tail and flippers visible. Soft hand-painted watercolour and coloured-pencil texture, clean readable silhouette, gentle cream belly and subtle darker spots, charming storybook style close to the supplied Little Nessies researcher and sales-director references, but simpler with fewer tiny details for 40px readability. Input image is the approved Nessie style reference. Match its anatomy, texture, friendly expression, pose and scale. Subject: member avatar (not a helper), peach orange body, with only holding one large paintbrush in one flipper. Accessory must be large and unmistakable. Exactly two flippers; no extra limbs. No scene, no shadow outside body, no text, no watermark, no border, no extra limbs. Actual transparent alpha background.
```

### Dark lockup attempt 1 (rough alpha edges)

```text
Use case: logo-brand. Create a horizontal Nessie Family logo lockup on a truly transparent canvas, wide aspect ratio about 3.8:1. Input is the approved Family N mark: reproduce that mark exactly on the left, complete, with its green, blue, yellow and pink partitions. To the right place the exact words "Nessie Family" on ONE horizontal baseline, spelled N e s s i e [space] F a m i l y. Typeface: friendly rounded bold humanist sans serif, clean professional legible lettering, not childish handwriting. Text colour pure white #ffffff for use on dark backgrounds. Balanced optical alignment, generous gap between symbol and wordmark. Tight useful composition with 8% clear margin around. No other words, no tagline, no extra symbols, no tile, no background, no watermark. All outside the artwork genuinely alpha transparent.
```

### Dark lockup attempt 2 (rough alpha edges)

```text
Use case: logo-brand. Create a horizontal Nessie Family logo lockup on a truly transparent canvas, wide aspect ratio about 3.8:1. Input is the approved Family N mark: reproduce that mark exactly on the left, complete, with its green, blue, yellow and pink partitions. To the right place the exact words "Nessie Family" on ONE horizontal baseline, spelled N e s s i e [space] F a m i l y. Typeface: friendly rounded bold humanist sans serif, clean professional legible lettering, not childish handwriting. Text colour pure white #ffffff for use on dark backgrounds. Balanced optical alignment, generous gap between symbol and wordmark. Tight useful composition with 8% clear margin around. No other words, no tagline, no extra symbols, no tile, no background, no watermark. All outside the artwork genuinely alpha transparent. Correction: crisp smooth solid typography with clean antialiased edges. Absolutely no paint splatter, halos, grain, sketch lines or distressed holes. Match the exact spacing, lettering shapes and layout of the second input (approved light lockup), changing only navy lettering to solid white. Keep transparent holes inside letters.
```

### Dark lockup attempt 3 (rough alpha edges)

```text
Use case: precise-object-edit. The input is the approved horizontal Nessie Family logo with dark navy words. Change ONLY the fill colour of the letters from navy to very light cool grey #d9e4f5. Keep the exact original letter outlines and alpha boundaries without expanding, distressing or adding any marks outside the letters. Preserve the original multicolour N and its exact position. All letter counters remain transparent. Output transparent PNG. NO white colour, NO shadow or halo. Text remains exactly "Nessie Family".
```

### Dark lockup attempt 4 (rough alpha edges)

```text
Use case: precise-object-edit. Input is the approved Nessie Family logo for light backgrounds. Make a version for dark backgrounds. Change ONLY the navy letter fill of "Nessie Family" to vivid bright cyan-blue #03a9ff, one of the Nessie brand colours. Keep exact lettering shapes, spacing, baseline, N mark and composition. Use solid cyan-blue typography, not pale or white. All background and letter counters transparent. No new elements, no text changes, no halos or shadows. Smooth crisp edges.
```
