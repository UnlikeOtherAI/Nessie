# Area 7: parental controls, family safety and location, children's phones and watches, kids' messengers

Researcher 7 of 10. Date of research: 2026-12-22. 11 of 12 web searches used.

**How to read the evidence tags.** *[live]* = read today on a live page (WebFetch) or in a search result. *[memory]* = from my training data, not checked today; treat it as a lead, not a fact. *[secondary]* = a third-party page I read today (news, review site, aggregator) that I could not tie to a primary source.

**Web access:** worked, but several key pages refused automated reads (HTTP 403): life360.com membership and privacy policy, Discord support, The Atlantic, Axios. Google's Family Link home page returned only a title. Pinwheel's and Troomi's own plan pages returned 404. Where that happens I say so. Prices for Life360, Gabb and Troomi are therefore weakly verified.

---

## 1. In-depth records

### 1.1 Apple Screen Time, Family Sharing and Child Accounts
1. **Maker / status:** Apple, US. Live. Large changes announced 11 June 2025 (iOS 26) and 8 June 2026 (iOS 27, arriving this autumn) *[live: apple.com newsroom 2025/06 and 2026/06]*. Apple's own support page, dated 14 December 2026, already documents iOS 27 controls *[live: support.apple.com/en-us/105121]*.
2. **Platforms:** iPhone, iPad, Mac, Apple Watch, Vision Pro. Apple only.
3. **What it does:** the child has their own Apple Account inside a Family Sharing group. The parent sets time allowances by category, schedules (for example school time), app approval, website approval, and who the child may message, call or FaceTime.
4. **Built around:** a household. Each member has their own Apple Account. The page stresses the child "isn't sharing an account with anyone else" *[live]*. Child Account is required under 13 and available up to 18; minimum ages vary by country *[live, 2026 newsroom]*.
5. **Children and teens:**
   - Ask to Buy and Ask to Browse are on by default under 13; Limit Adult Websites is on by default under 18 *[live]*.
   - Teens 13 to 17 get web filters and Communication Safety from the start, on a Child Account or a standard account *[live, 2025 newsroom]*.
   - Communication limits: a child must ask before contacting a new number, and the parent approves with one tap in Messages. Messages from unknown senders stay hidden until a parent approves *[live]*. Third-party apps can use PermissionKit to send chat/follow/friend requests to a parent for approval *[live, 2025]*.
   - Communication Safety blurs nudity (Messages, FaceTime, Shared Albums); the 2026 update adds gore and violence *[live]*.
   - A child can request an exception to a Screen Time limit (iOS 26+) *[live]*.
   - Age range sharing: the parent chooses always / ask each time / never, and a child with managed Screen Time cannot change it. Apps get an age range, not a birthday, via the Declared Age Range API *[live]*. State laws are driving this: Utah (from 6 May 2026), Louisiana (1 July 2026), Texas (from 4 June 2026, after a court lifted an injunction on SB 2420; parents can revoke consent for any app they approved) *[live, developer.apple.com via search result summary]*.
   - **Not stated on any page I read:** what the child is shown about what the parent sees. The support page does not say.
6. **AI:** none in this area. The "age-based guidance from expert research" for time allowances is a preset, not AI *[live]*.
7. **Setup:** needs a Family Sharing group and the parent in the child's contacts. Streamlined account conversion for under-13s has existed since iOS 18.4 *[live]*. Known friction (memory, not checked): Screen Time bugs, and children finding workarounds.
8. **Price:** free with the device. Apple only.
9. **Privacy:** Apple has no regulator action on this feature that I found. Age range sharing is an explicit privacy design (range, not birthday).
10. **Customers:** I did not read store ratings or reviews for this.
11. **Sources:** support.apple.com/en-us/105121; apple.com/newsroom/2025/06/apple-expands-tools-to-help-parents-protect-kids-and-teens-online/; apple.com/om/newsroom/2026/06/apple-previews-new-child-safety-features/; developer.apple.com age-requirements news (search result only).

**Why it matters to us:** a child's inbox where unknown senders are hidden and a parent approves a new contact with one tap in the same thread is the lowest-friction approval pattern I found. Apple's weakness is that the child-facing explanation is invisible in the documents; the child learns of supervision only by hitting a wall.

### 1.2 Google Family Link
1. **Maker / status:** Google, US. Live *[live: help pages in search results; families.google.com home page returned only its title]*.
2. **Platforms:** Android, iOS companion app for parents, Chromebook, Chrome.
3. **What it does:** the parent manages a child's Google Account: app approval, screen time, bedtime, location of the child's Android device, content filters.
4. **Built around:** a household with a "family manager". Each child has their own Google Account. Teens can be supervised on an existing account (since September 2018) *[live, blog.google 2018]*.
5. **Children and teens:**
   - Teens may turn supervision off, and the parent is notified *[live, 2018 blog]*. A later help page says that if a teen stops supervision without the parent, the parent is notified and supervised Android devices are locked temporarily; teens under 18 need a parent's approval to stop *[secondary: Google help text in search summary, not read in full]*.
   - **At 13 (or the country's age):** child and parent get an email. The child can keep the supervision or take control of the account. If the child takes control, location sharing turns off and the child decides whether to turn it on again *[secondary, same source]*.
   - Parents cannot remotely watch the screen or see past searches *[secondary]*.
   - Chrome: content filter choice, allow/block sites, Incognito is disabled while the child is signed in via Family Link. The child can ask "in person" (Android and Chromebook only) or "in a message" that notifies the parent. On Windows, Mac, iPhone and iPad the child can sign out of Chrome or use another browser, where the settings do not apply *[live, support.google.com/families/answer/7087030]*.
   - Supervision is visible to the child (the child sees requests and limits). I found no page that lists exactly what the child sees.
6. **AI:** not in the area.
7. **Setup / price:** free per an undated App Store listing *[secondary]*. Could not verify current price from Google.
8. **Privacy:** Google publishes a parental disclosure for under-13 accounts (families.google.com/familylink/privacy) *[exists, not read]*. I found no regulator action tied to Family Link itself (Google/YouTube's 2019 COPPA settlement is a separate matter, *memory*).
9. **Sources:** support.google.com/families/answer/7087030; blog.google (2018 post); search result summaries of support.google.com/families/answer/7101025 and 9055704.

**Why it matters:** the best age-transition pattern I found. At 13 the child is asked, and the child's own control starts only by handover. The weak point is that a teen who takes control also loses parent location, with no middle path.

### 1.3 Microsoft Family Safety
1. Microsoft, US. Live *[live: microsoft.com page]*.
2. **Platforms:** Windows, Xbox, Android, iOS app for parents. Screen-time limits work on Windows 10/11, Xbox and Android apps; web filters work only in Edge, and the page says other browsers are blocked for filters to work *[live]*.
3. Features read today: screen-time limits for devices/apps/games, screen-time requests, activity summaries, content filters, content-filter requests *[live]*. The page does not list price, location or driving safety, age rules or any 2025-26 changes. (Memory: location sharing and driving reports exist; unverified today.)
4. Gap: blocking other browsers is a clear annoyance for families that use Chrome or Safari.
5. Sources: microsoft.com/en-us/microsoft-365/family-safety.

### 1.4 Life360
1. **Maker / status:** Life360 Inc., US (Nasdaq and ASX listed). Live. Q3 2026 results were reported *[secondary: Morningstar headline]*. Acquired ZenScreen (November 2019), Tile ($205 million, announced November 2021), Jiobit *[live: Wikipedia for first two; Jiobit memory]*.
2. **Platforms:** iOS, Android, Tile and Jiobit hardware.
3. **What it does:** a shared map of "Circle" members, place alerts, driving reports, crash detection, SOS, location history.
4. **Built around:** a household or friends group, each person with their own account. Aimed at the whole family, not only children.
5. **Children and teens:** the Wikipedia article records a 2019 Washington Post piece saying parents' use "resembled emotional abuse", and a "Bubbles" feature (October 2020) that lets a user share only an approximate location for a set time, launched after teen criticism *[live: Wikipedia]*. Members of a Circle can see each other's presence (memory). Children can turn off location, which tells the parent. Teens' workarounds: swapping phones or airplane mode *[live: Axios via search summary]*.
6. **AI:** none that I verified.
7. **Price:** two sources agree on US monthly prices Gold $16.99 and Platinum $24.99, Silver $9.99 *[secondary: price trackers, 9 November 2026; Life360's own US page was blocked]*. Life360 reports about 98 million monthly users (MIT Technology Review, August 2026) or 100 million (Wikipedia infobox) *[live]*.
8. **Privacy record:** The Markup reported in 2021 that Life360 sold precise location data to brokers; its policy said the data "does not reasonably identify you directly"; the company said in January 2022 it had stopped *[live: Wikipedia]*. August 2023: alleged stalking victims sued Tile, Life360 and Amazon *[live: Wikipedia]*. 2024: Sky News called it "stalkerware" *[live: Wikipedia]*. 2026: The Atlantic argued these apps can harm parents' and teenagers' mental health *[live: Wikipedia; Atlantic page blocked]*. A claimed federal class action over sale of location data in the Northern District of California appears only on promotional law-firm pages *[secondary, unverified; do not rely on it]*. No FTC action on Life360 found.
9. **Customers:** most "teens want to be tracked" figures come from Life360's own surveys (the 9to5mac author flagged the conflict of interest and a mismatch of age groups) *[live via search summary]*. A University of Michigan survey found more than half of parents of 18 to 25-year-olds track them *[live via search summary: Axios/ABC7]*.
10. **Sources:** en.wikipedia.org/wiki/Life360; search results for Life360 pricing, teens' tracking.

### 1.5 Bark (app, Phone, Watch, Home)
1. Bark Technologies, US. Live *[live: bark.us/pricing]*.
2. **Platforms:** iOS, Android, own phone (Bark Phone, Phone Pro), watch, router device (Bark Home).
3. **What it does:** scans texts, social media, email, web, photos, video and audio and alerts the parent to flagged risks; location; screen time; blocking. Up to 60 days of text history is scanned when a device connects.
4. **Prices today** *[live]*: App $14/month or $99/year (7-day trial); Bark Sync for iPhone/iPad $6/month or $49/year; Watch device $238 (list $288) plus $15/month; Phone $260 (list $360), plans $29/month (Starter: no internet, app store or games) to $79/month; Home from $6/month or $79 one-time.
5. **Child told?** The page says little. A testimonial says Bark tells kids during setup it is not meant to invade their privacy. Some platforms need the child's own login during setup *[live]*.
6. **Scale and critique:** Bark says it scanned 11 billion messages from 7.5 million US children in 2025, with a free school programme in over 3,700 districts. MIT Technology Review (19 August 2026) records false alarms: an 11-year-old's message about a service dog flagged as self-harm, and a friend's parents cut off contact; a test phone set up as a 10-year-old's flagged for grooming because of a saved password *[live]*.
7. Privacy record: no breach or regulator action found today.
8. Sources: bark.us/pricing; technologyreview.com/2026/08/19/1141623/child-monitoring-apps-need-reboot/.

### 1.6 Qustodio
1. Qustodio (Spain/US). Live *[live: qustodio.com/en/premium]*.
2. UK prices read today: Basic £43.95/year (5 devices), Complete £75.95/year (unlimited family devices); free tier protects one device; 30-day money back; promo UNWRAP10 to 31 December 2026 *[live]*. Per the FAQ, Complete adds call and message monitoring, custom rules, YouTube monitoring.
3. Platform limits: panic button and some social alerts Android-only; calls/messages monitoring on iOS needs a Windows or Mac computer *[live]*. The page does not describe what the child sees.
4. Customer view: heaviest negative volume on iOS because of Apple restrictions; one Trustpilot reviewer said WhatsApp cannot be read on Apple devices *[secondary]*. Trustpilot score not read.

### 1.7 Canopy
US. Live. Essential $8.33/month (1 device), Plus $9.99 (3), Premium $12.50 (10), billed annually, 7-day trial, no free plan, 30-day refund, "as of November 2026". Cancel in app, dashboard or app store; deleting the app does not cancel. Filters porn, lingerie and swimwear, AI chatbots; removal prevention; sexting prevention; accountability partner. Does not describe what the child sees *[live: canopy.us/pricing]*. On-device filtering is the privacy angle.

### 1.8 Kaspersky Safe Kids
Kaspersky. Live. No standalone price; sold as "1 YEAR FREE" inside Kaspersky Premium. Age-specific settings for 3-5, 6-12, 13-18; "child limit bar" that lets kids view their rules; GPS; YouTube reports; Windows, macOS, Android, iOS *[live: kaspersky.co.uk/safe-kids]*. The child limit bar is one of the few pages where the child is shown the rules on purpose.

### 1.9 Meta Messenger Kids (being folded into Messenger)
1. Meta, US. **Standalone app ending.** Announced 3 December 2026; existing accounts move gradually "in the coming months" into dedicated child profiles inside Messenger, with parents emailed, notified in-app and reminded on the day *[live: about.fb.com/news/2026/12/new-updates-to-messenger-kids-more-control-for-parents/]*. Meta also closed the Messenger website in April 2026 (secondary: TechCrunch headline 19 February 2026).
2. **Parents see more:** Family Center now shows text, audio and GIFs, not only photos and video; also messages Meta removed for rule breaches (unless law prevents it); daily limits and scheduled breaks *[live]*.
3. **Contact approval:** kids chat only with parent-approved contacts by default; parents can remove a contact any time and add their own Facebook friends, such as grandparents, to the child's list *[live]*.
4. **Child told:** the page does not say whether children are told about the transition or the wider view. Parents are told when a child blocks or reports someone, and children are encouraged to tell parents about inappropriate messages *[live]*.
5. **Encryption:** chats "won't be end-to-end encrypted". Meta says it does not use these profiles for ads, they are not discoverable on Facebook, and no Facebook account is created *[live]*.
6. Ages: only "pre-teen" and "teen" profile types are named; no ages given.
7. **Lesson:** a family's chat tool changed under them with notice by email. Ending the app and changing what parents see are two changes at once.

### 1.10 Kinzoo (Messenger, Together)
1. Kinzoo, Canada (memory). Live. Two apps listed today: Kinzoo Messenger and Kinzoo Together (video calls with books and games) *[live: kinzoo.com]*. No "Kinzoo Kids" or "Tag" shown.
2. **Contacts:** a parent starts the account with an email and a birth year and approves each child by email. Family accounts connect automatically. Outside people connect through a "magic code" that the parent must approve. Adults invite by email or text. Parents cannot read private chats between others but "can always access kid accounts via pin codes" *[live: Common Sense Media]*. Rated "age 6+" by Common Sense; parent reviews average 11+.
3. **Grandparents:** Together works for grandparents; one reviewer says "only one family member pays the subscription" *[live: kinzoo.com, site contradicts itself on free vs subscription]*. No fee data verified.
4. Claims "no strangers, targeting, data mining"; kidSAFE and COPPA badges shown but unverified *[live]*. Store ratings about 4.7 on both stores *[secondary]*.

### 1.11 Gabb
Gabb Wireless, US. Live. Gabb Phone 4: device $249.99 (on sale $229.99); Unlimited plan $35.99/month with a one-year contract ($100 early termination fee falling $10/month from month 3) or $38.99 without; one-time $30 activation fee. No browser, no social, no app store (16 preloaded apps), GPS refresh about every 15 minutes, AI filtering of images in messages, video calls disabled on detected nudity, no group video or unknown callers. Contacts are child-managed by default; parents get alerts through the Gabb Messenger Parent app *[live: gabb.com/pages/plans]*. Pinwheel's own comparison states Gabb has one "full access" mode, no schedules (a competitor claim) *[live, vendor claim]*. Other sources list lower phone prices ($159.99 to $169.99) *[secondary]*, so prices vary by model and date.

### 1.12 Pinwheel
Pinwheel, US. Live *[live: pinwheel.com Gabb comparison page; main plans page returned 404]*. Genesis 4 phone from $119; Caregiver Portal only $17.99/month ($174.99/year) with your own carrier; Pinwheel Wireless $29.99/month (5 GB); Watch $14.99/month. **Safelist**: only approved numbers can call or text; image texting can be allowed per contact; parents can view texts and call history including deleted texts (this is the strongest parent view of any phone read today); schedules ("school", "everything", "family time"); 1,200+ vetted apps; Play Store can be enabled except social and adult. No social media, no default browser. SafeWise rated it 4.5/5 and "best value" *[secondary]*. Whether the child is told that deleted texts are visible: not stated.

### 1.13 Troomi
Troomi Wireless, US (AT&T network only per one review). Live (not verified on its own site; both Troomi pages I tried returned 404). A Samsung Galaxy-based phone with a custom operating system and three escalating "stages", whitelist-only browser. Prices conflict: $249.95 per The Gadgeteer; about $180 plus $20 to $45/month per a 2026 aggregator *[secondary, conflicting]*. SafeWise: best first phone, ages 10-11 *[secondary]*. **The staged design (the phone's rules loosen as the child ages) is the part to study; I could not read how the stages are explained to the child.**

### 1.14 Instagram Teen Accounts
Meta. Live. Announced 17 September 2024: automatic Teen Accounts, private by default, strict messaging limits, most restrictive sensitive-content setting, 60-minute daily reminder, Sleep mode 10 pm to 7 am. Under 16 need a parent's permission to loosen protections; parents of 16+ can switch on supervision but are not required to. A parent sees who the teen messaged in the past seven days, but not the content, plus daily limit and topics the teen chose *[live: about.instagram.com blog]*. Teens already on Instagram were notified before the move. An independent 2025 review found only 17% of tested safety tools worked as advertised *[live via MIT Technology Review]*. In March 2026 a New Mexico jury verdict of $375 million was recorded against Meta (that is the whole company, not only Instagram) *[live: MIT Technology Review]*.

### 1.15 Snapchat Family Center
Snap. Live (2022 launch post only read). Parents see who the teen has added and who they talk to **without the content of conversations**; parents can report accounts confidentially *[live: values.snap.com, 9 August 2022]*. The page does not say how teen and parent invite/accept each other. Memory: both sides must opt in.

### 1.16 Roblox Kids and Roblox Select
Roblox. Announced 13 April 2026; rollout from early June 2026. **Roblox Kids ages 5 to 8** (communication off by default, games with Minimal/Mild labels, "distinct background colour"); **Roblox Select ages 9 to 15** (up to Moderate); 16 and over unchanged. Kids moves to Select at 9 and Select to standard at 16. Parents can block games and manage chat through age 15, approve specific games, see games played and friends, and correct a child's age once *[live: about.roblox.com/newsroom/2026/04/...]*. Facial age checks are required for chat (processed by Persona and deleted at once) *[live via search summary]*. Came after lawsuits *[secondary: click2houston]*. A child's app that looks different by age band is the only product I found that changes visual treatment with age.

### 1.17 Discord Family Center
Could not read (support page 403). From memory: teen opts in, parents see friend and server lists and recent contacts, not message contents. **Unverified today.**

### 1.18 Smartwatches
- **Garmin Bounce 2:** launched 17 September 2025. US price quoted as $299.99 by retailers/reviewers and $399.99 in Garmin's announcement (sources conflict); LTE subscription $9.99/month or $99.99/year *[secondary: search summaries]*. Bounce 1 was $150.
- **Xplora XGO3:** $129.99 at Best Buy *[secondary]*; subscription terms not found.
- **Fitbit Ace LTE:** status and price not found.

### 1.19 Others in the seed list, not verified
Aura (family plan, wellbeing score, bundle with identity protection; Aura Parents "shows parents a well-being score and sends self-harm alerts" per MIT Technology Review *[live]*), Net Nanny (pricing page 404), FamiSafe, Norton Family, JusTalk Kids, Stars Messenger: no live data read. JusTalk Kids: parents are notified of and approve friend requests, premium tier removes ads and adds call recording *[secondary: search summary]*. Stars Messenger: nothing found.

---

## 2. What children and teenagers say (evidence)
- **MIT Technology Review, 19 August 2026**, a scrape of over 600,000 app reviews. In about 14,000 reviews by kids: about 1 in 7 grateful; nearly 1 in 5 felt watched or stripped of privacy; about 1 in 10 said it broke trust; 1 in 12 anxiety or distress; about 7% described a concrete way around the app. Among adults looking back, 1 in 8 describe lasting harm. Parents rated screen-time limiters and location trackers 4-5 stars 74-78% of the time; content scanners 44-48% *[live]*. No controlled trial shows commercial monitoring reduces harm. A 2019 meta-analysis: children disclose less to parents as they age. A 2020 test of "Circle of Trust" (17 parent-teen pairs) found it more useful and less corrosive than a stricter app.
- **Axios 2024** (via search summary): tracking escalates to scolding over a late Saturday; high schoolers swap phones or use airplane mode *[secondary]*.
- **Life360's own survey** says teens want to be tracked; the numbers are contested *[live via search summary]*.
- Gen Z share location with friends more than any other group (Life360 data, via HuffPost) *[secondary]*; teens locate friends by choice, which is a mutual model, not a one-way one.

## 3. Supervision shown to the child, and age
| Product | Told / visible to child? | Change with age |
|---|---|---|
| Apple | Child sees blocked items and can request; page does not describe a "what you can see" view | Under 13 stricter defaults; 13-17 filters and Communication Safety on; account can stay a child account to 18 |
| Google Family Link | Supervision visible; email at 13 | Child chooses at 13 to keep or leave; under 18 a parent approves leaving (help text, secondary); location off when child takes control |
| Instagram | Teen notified of move; parent sees who messaged, not content | Under 16 parent must permit loosening; 16+ supervision optional |
| Roblox | Visual look differs by band | Kids 5-8, Select 9-15, standard 16+ |
| Kaspersky | "Child limit bar" shows rules | settings for 3-5, 6-12, 13-18 |
| Messenger Kids | Parents notified of blocks/reports; page silent on child | pre-teen / teen profile types |
| Bark | Testimonial says kids are told at setup | none described |
| Pinwheel | Not stated; parent can read deleted texts | none described |

## 4. Contact approval models
- **Parent approves each contact** (Messenger Kids, Kinzoo, JusTalk Kids, Apple, Gabb with parent-managed contacts, Pinwheel Safelist). Grandparents: Messenger Kids lets the parent add their own Facebook friends; Kinzoo lets adults invite by email/text and use "magic codes"; Apple and Pinwheel work with phone numbers, so a grandparent needs nothing installed.
- Friction I can infer from the pages: Messenger Kids needs the grandparent on Facebook; Kinzoo needs an app and a parent approving a code; phone-based models need no app on the other side.
- **Mutual and private by default** (Snapchat, Instagram): friends must be mutual, no public profile.

## 5. Privacy, regulators and breaches, with dates
- Life360: 2021 The Markup, precise location sold to brokers; reported stopped January 2022 *[live: Wikipedia]*; August 2023 stalking lawsuit including Tile and Amazon *[live: Wikipedia]*.
- Meta: Messenger Kids chats are not end-to-end encrypted (3 December 2026) *[live]*; March 2026 $375 million New Mexico verdict *[live: MIT TR]*; MIT TR notes encrypting Messenger cut reports to NCMEC by nearly 20% *[live]*.
- Sideloaded monitoring apps: a 2025 audit found nearly half "functionally indistinguishable from stalkerware" *[live: MIT TR]*.
- Roblox: lawsuits preceded the 2026 age checks *[secondary]*.
- Breaches of Qustodio, Bark, Aura, FamiSafe: **none found today.** (Memory only: past exposure of parental-control or stalkerware data on other brands; not verified.)
- Apple/Google: not a privacy complaint area in anything I read.

## 6. Prices summary (read today, [live] unless marked)
Bark App $14/month or $99/year; Qustodio £43.95 to £75.95/year; Canopy $8.33 to $12.50/month annual; Gabb $35.99/month plus $30 activation; Pinwheel $17.99 to $29.99/month; Life360 Gold $16.99, Platinum $24.99 [secondary]; Garmin Bounce 2 $299.99 plus $9.99/month [secondary]; Bark Watch $15/month plus $238; Family Link, Screen Time free.

---

## 7. Long tail
| Name | Maker | What | Status | URL |
|---|---|---|---|---|
| Aura Parental Controls | Aura | Family bundle with identity protection, wellbeing score | Live (price not read) | aura.com |
| Net Nanny | Zift | Filtering, monitoring | Live? (pricing page 404) | netnanny.com |
| FamiSafe | Wondershare | Monitoring | not read | famisafe.wondershare.com |
| Norton Family | Gen Digital | Monitoring | not read | norton.com/products/norton-family |
| JusTalk Kids | JusTalk | Kids video/chat, parent approves friends | Live per roundup | justalk.com |
| Stars Messenger | not found | Kids messenger | not found | none |
| Kinzoo Together | Kinzoo | Video calls with games | Live | kinzoo.com |
| Fitbit Ace LTE | Google | Kids watch | unknown | fitbit.com |
| Xplora XGO3 / X6Play | Xplora | Kids watch | Live (retail listing) | xplora.com |
| Bark Phone / Phone Pro / Home | Bark | Locked-down phones, router | Live | bark.us |
| Pinwheel Watch | Pinwheel | Watch | Live | pinwheel.com |
| Troomi | Troomi | Staged phone | not read directly | troomi.com |
| MMGuardian | MMGuardian | Parent control | Live per search list | mmguardian.com |
| Kidslox, Ohana | various | Parent control apps | Live per search list | |
| FlashGet Kids | FlashGet | Screen mirroring, camera access | Live per MIT TR | |
| Gaggle | Gaggle | School monitoring | Live per MIT TR | |
| Circle of Trust, MOSafely | university labs | Research prototype parent-teen tools | research | |
| Joey Family | independent | wellbeing tool | per MIT TR | |
| Messenger (website) | Meta | Closed April 2026 | Shut down | |
| Jiobit | Life360 | Child wearable | Owned by Life360 (memory) | |
| Tile | Life360 | Trackers | Owned by Life360 | |

---

## 8. Four lists

### What nearly everyone does
- Parent approves apps, contacts and screen time; a request from the child goes to the parent.
- Defaults get stricter below 13 and ease at 13 or 16.
- Messages from unknown people are hidden or blocked until approved.
- Parents see usage and location; reading content is rare, split between metadata-only (Instagram, Snapchat) and full scanning (Bark, Pinwheel).
- Monthly subscription per child or device; the free tiers are narrow.
- Nothing is end-to-end encrypted for children (Messenger Kids says so).

### Done well and worth taking
- **One-tap parent approval inside the thread** where the child was blocked (Apple Messages).
- **Child chooses at 13**: Family Link's email to both and handover. Pair it with a gradual, visible loosening.
- **Look and defaults that change with age** (Roblox Kids 5-8 and Select 9-15; Kaspersky's 3-5, 6-12, 13-18 bands).
- **Child limit bar** that lets kids see their own rules (Kaspersky).
- **Metadata-not-content for teens** (Snapchat, Instagram: who, not what).
- **Age range, not birthday**, shared on a parent's choice (Apple).
- **Approved contacts needing no app** (phone-number Safelist; grandparent added by the parent).
- **Mutual location sharing with a coarse option** (Life360 Bubbles).
- **Cancel in the app** and a refund window (Canopy).

### What harms or annoys customers
- Being watched without a say: nearly 1 in 5 kids' reviews felt watched; 1 in 10 said trust broke; 1 in 8 adults' reviews describe lasting harm (MIT TR).
- False alarms with real consequences (service-dog message flagged; grooming flagged from a saved password).
- iOS limits make monitoring apps unreliable; features differ by platform (Qustodio).
- Location-data sale history (Life360, 2021) and "stalkerware" labelling.
- Parents reading deleted texts (Pinwheel) with no stated child disclosure.
- Contract traps: Gabb early-termination fee, $30 activation; Canopy deleting the app does not cancel.
- Changing family tools without choice: Messenger Kids standalone app ending, parent view widened, no end-to-end encryption.
- Microsoft blocking other browsers; Family Link's child can sign out of Chrome on iOS/desktop.
- Workarounds children find (about 7% of kids' reviews mention one).
- Tracking continuing into adulthood: more than half of parents of 18-25 year-olds track them (University of Michigan, via Axios search summary).

### What nobody does (gaps for a whole family)
- A child-facing page that says plainly **what each adult can see, and why**, and what changes at each birthday. I found no product that documents it.
- **One shared household space** where children, teenagers and parents all talk and plan, rather than a child's locked-down island next to the parent's real tools. Every product is a parent console plus a child device.
- A **graduated hand-over from supervision to adulthood** across a whole family, including teenagers who earn a say and a record of what was loosened (Google asks once at 13; Roblox moves at 16; nothing covers 16 to 18+).
- **Two-way visibility**: parents also being visible to the family (Life360 circles show everyone, but nothing covers parents' own supervision).
- **Grandparents and friends joining a child's circle** easily without an account in the vendor's ecosystem and with the child having a say.
- Chores, lists and calendar integrated with the child's chat.
- **AI helpers for children with transparent supervision.** I found no product where a child talks to an AI helper under a clear, visible policy (Canopy filters AI chatbot content; nothing else in this area).
- Proof that monitoring helps: no controlled trial exists (MIT TR).

## 9. Could not verify
Life360 US official price and policy; Discord Family Center today; Snapchat after 2022; Google's own price page and exact teen-supervision text; Net Nanny, FamiSafe, Norton, Aura, JusTalk, Stars, Fitbit Ace prices and status; Troomi and Pinwheel main pages; Trustpilot and store ratings for almost everything; any breach record for the commercial parental-control brands; whether any product tells the child what the parent sees (the pages I read are silent).
