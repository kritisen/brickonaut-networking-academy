# Brickonaut Networking Academy

A space-themed trainer for general networking fundamentals, built to learn cloud and Databricks networking. You play a cadet linking humanity's lakehouse fleet across the solar system while a rogue AI, **NULL ROUTE**, cuts the links. You learn by flying missions, the Repair Bay drills what you missed, and the Captain's Log tracks how you improve.

**Play online:** https://kritisen.github.io/brickonaut-networking-academy/

Playing as a guest needs nothing. Optionally you can also:
- **sign in** with Google (GitHub planned), with a **cloud save** that follows you between devices;
- join the **leaderboard** under a generated space pseudonym.

Accounts run on Neon (Postgres + Neon Auth + Data API). `js/backend-config.js` points at the owner's Neon project (main branch, **US East, `aws-us-east-2`**); with a blank config the game plays as a guest-only game and the Leaderboard shows "coming soon". Sign-in is **Google only for now** (GitHub once its OAuth app is set up). See [Accounts](#accounts). The published site also collects anonymous usage stats with Google Analytics (EU/EEA, UK and Swiss players are asked first); see [Privacy](#privacy).

![Title screen](screenshots/01-title.jpg)

![Galaxy map](screenshots/11-galaxy-map-progress.jpg)

## Launch

Open `index.html` in a browser. You can double-click it, since it runs straight from `file://`. There's no build step, server, network access, or dependency. It works offline in Chrome, Safari, Edge, and Firefox on a laptop, an iPad or a phone.

Progress saves to `localStorage` in that browser.

The game keeps its progress under `bna.v2.progress` (an internal key name). Earlier releases of the game at this same address saved under `ona.progress.v1`, in the same browser storage. The first time the game starts without a save of its own, it **copies that earlier save once, read-only**, settings and usage-stats answer included, so returning players keep everything and aren't asked again. It never writes or deletes the old key. Clearing progress later does not bring the old copy back (an import mark, `bna.v2.importedV1`, records that it happened). `tests/unit_account.mjs` checks this against the last earlier release's own save code.

### On a phone

The game also plays on phones, in portrait and landscape. Everything is tap-sized (44 px targets), and keyboard hints are swapped for tap wording on touch screens. The galaxy map pans sideways above a compact mission card. In a mission, a two-row HUD and a slim ship strip sit above the question, and **Lock in** sticks to the bottom of the screen. Sequence steps get larger ▲/▼ buttons and still drag with a finger. Diagram questions and concept figures scroll sideways inside their frame rather than shrinking to unreadable text. A focused number field scrolls clear of the on-screen keyboard. Journeys stack in portrait (turn the phone sideways for a bigger holo-sim) and sit side by side in landscape.

| | |
|---|---|
| ![Question on an iPhone](screenshots/mobile/03-multiple-choice.jpg) | ![Concept figure after a wrong answer on an iPhone](screenshots/mobile/07-feedback-concept.jpg) |

## How to play

| Thing | What it does |
|---|---|
| **Galaxy map** | Pick a world with a click or <kbd>←</kbd>/<kbd>→</kbd>, then press <kbd>Enter</kbd> to launch. Your ship flies between planets. |
| **Two tracks** | A banner at the top of the map splits the worlds into **Networking fundamentals (Worlds 1–3)** and **Databricks networking (Worlds 4–6)**, and the map groups them in two labelled bands. Already know the basics? **Start Databricks track → World 4** flies you to Mars Colony and puts focus on *Launch mission*, so one more tap or <kbd>Enter</kbd> starts it. With Free roam off and World 4 still locked, the button still takes you there, and the card explains the lock and offers **Turn on Free roam**: the same switch as in Settings, so you choose. |
| **Missions** | Each world has a commander briefing, 12 questions ordered easy to hard (the boss uses all 15 scenarios), a mid-mission twist that turns on **Overdrive** (×1.5 XP), and an outro. |
| **Shields / hull** | They act as lives: 3 per mission, 5 for the boss. A wrong answer or wrong scenario step costs a hull point, and every streak of 5 restores one. The ship's shield bubble fades as you lose points. At 0 the ship powers down and is towed to the Repair Bay. |
| **XP and streaks** | Base XP depends on difficulty. A streak multiplies it ×1.5 after 3 in a row, ×2 after 6, and ×3 after 10. Answers under 20 s earn a speed bonus. Rank goes from Cadet up to Fleet Admiral. |
| **Stars** | 3★ needs ≥90% accuracy, 2★ ≥75%, 1★ ≥50%. **2★ unlocks the next world** when gating is on. *Settings → Free roam* is on by default, so every world is open; turn it off to play them in order. |
| **Boss: Deep Space** | Multi-step architecture and troubleshooting scenarios on a 15-minute clock. The clock pauses while the game is paused. |
| **Training sim** | Ten random questions from one world, with no shields or stars and half XP. |
| **Repair Bay** | The hangar where your ship is docked. Every damaged module is labelled on the ship. Underneath, it's Leitner spaced repetition. Any miss goes to bay 1. A correct answer moves a part up a bay **only once its review is due** (review intervals: now, 4 h, 1 d, 3 d, 7 d), and clearing bay 5 marks it repaired. Another miss sends it back to bay 1. *Start repair run* serves the due parts. *Drill all damaged* is practice: early hits don't skip bays. |
| **Captain's Log** | Accuracy is credit earned ÷ graded attempts, and multi-part scenarios earn partial credit per step (2 of 3 = 0.67). Shows overall KPIs, a radar of accuracy by sector, the accuracy trend over sessions, your weakest 5 topics (each with a **Drill** button), accuracy per topic, time per question by type, and best scores. **Export JSON**, **Import JSON**, and **Reset** are here too. |
| **Top bar** | Galaxy map, Journeys and Leaderboard sit in the top bar, with sign-in, Settings and mute. **Repair Bay** and **Captain's Log** are in the **☰ menu** at the far right: a red dot on ☰ means parts are due for repair, and the Repair Bay item shows how many. Open it with a click, a tap, or <kbd>Enter</kbd>/<kbd>Space</kbd>/<kbd>↓</kbd> on ☰; <kbd>↑</kbd>/<kbd>↓</kbd> or <kbd>Tab</kbd> move, <kbd>Esc</kbd> closes it and returns focus to ☰. It also closes on an outside click or tap and after you choose. The debrief's *sent to Repair Bay* button still goes straight to the bay. |

**Question types:** multiple choice, multi-select, numeric calculations (CIDR math, node sizing), sequence ordering (drag, or use <kbd>1</kbd>–<kbd>9</kbd> plus <kbd>↑</kbd>/<kbd>↓</kbd>), diagram questions where you click the broken component, and multi-part scenarios. Numeric CIDR questions include a collapsible "Nav computer" prefix table. Every answer shows an explanation, a **Concept** figure (below), and a **Source** link to the Databricks docs page the fact was checked against.

**Concept figures.** Every question (all 114) has an animated concept figure and a 1–3 sentence concept text. The concept text teaches the idea underneath the question, separately from the answer-specific explanation. The part that matters is highlighted: the right layer, record, port, route, hop, or the failing component. After a **wrong** answer the Concept block opens automatically. After a right answer it's collapsed, one click (or <kbd>Enter</kbd> on it) away. It works the same in missions, training sims and Repair Bay runs. Multi-part scenarios can switch figure per step: for example, the Azure 500-node sizing scenario shows the bit split for steps 1–2 and the VNet carve-up for step 3. The library has 34 figures, including OSI vs TCP/IP, the DNS record types, DNS resolution, CNAME chains and split horizon, port badges, CIDR bit splits with each cloud's reserved IPs, route tables with longest-prefix match, NAT/PAT, stateful vs stateless filtering, TLS, L4/L7 load balancers, proxies, hybrid links, endpoint types, control vs compute planes, SCC, AWS/Azure/GCP customer-managed networks, front-end vs back-end Private Link (per cloud), ingress controls, NCC, serverless network policies, Azure NAT Gateway vs a UDR to Azure Firewall, the storage firewall/NSP, and troubleshooting ladders.

![Concept figure after a wrong answer](screenshots/34-concept-tcpip-layers.jpg)

| | |
|---|---|
| ![CIDR](screenshots/36-concept-cidr.jpg) | ![Private Link](screenshots/37-concept-private-link.jpg) |
| ![Network policy](screenshots/39-concept-network-policy.jpg) | |

**Journeys (holo-sim).** A journey is an animated, clickable walkthrough of how a flow actually works, played in a full holo-sim overlay. Your ship is the client, servers are stations and satellites, the internet is a nebula, and a VPC/VNet or Databricks account is a station ring. Each step sends a glowing packet between the components involved, with Commander Vega narrating and an **Inside the packet** callout (fields like source/destination, flags, TTL, the route that matched). Tap or click any component, or Tab to it and press <kbd>Enter</kbd>, to scan it and get a tooltip. Controls are Back/Next, progress dots (jump to any step), **Autoplay**, a speed button (**1×**, **1.5×**, **2×**, saved in your settings), **Replay** and <kbd>Esc</kbd>. Autoplay starts as soon as a journey opens; pause it any time. With reduced motion on, it starts paused. On the keyboard: <kbd>←</kbd>/<kbd>→</kbd> step, <kbd>Space</kbd> or <kbd>P</kbd> autoplay, <kbd>R</kbd> replay, <kbd>1</kbd>–<kbd>4</kbd> answer. Each journey ends with one **check yourself** question. Answering it correctly earns a holo-sim badge, plus **+40 XP the first time** (replays are logged but earn no XP). While a journey is open, the boss clock is frozen.

| Journey | World | Questions mapped |
|---|---|---|
| DNS resolution (stub → recursive resolver → root → .com TLD → authoritative → cached for the TTL, plus the cached shortcut) | 1 | 4 |
| TCP handshake and teardown (SYN / SYN-ACK / ACK, data + ACKs, FIN/ACK ×2, TIME-WAIT) | 1 | 3 |
| Leaving a private subnet through NAT (route lookup, SNAT + PAT, IGW, reply via the table, unsolicited inbound dropped) | 2 | 5 |
| Carving a VPC into subnets (bit split, /16 → /20 → /24, AWS node sizing, two AZs, Azure/GCP reserved IPs) | 2 | 15 |
| TLS 1.3 handshake (ClientHello with SNI + key share, ServerHello, certificate + CertificateVerify, validation, mTLS and TLS inspection) | 3 | 4 |
| An HTTP request through a load balancer (TLS termination, path rules, X-Forwarded-For, reverse proxy, L4 vs L7) | 3 | 4 |
| A classic cluster starts (control plane → your cloud API, no inbound, outbound 443 to the SCC relay, instructions over the tunnel, data stays in your storage) | 4 | 5 |
| Azure NAT Gateway vs a UDR to Azure Firewall (automatic exit, no filtering, UDR to the virtual appliance, FQDN allow/deny, the "Internet" next-hop pitfall) | 4 | 2 |
| Front-end and back-end Private Link (privatelink CNAME, transit VPC endpoint, PAS, back-end workspace + relay endpoints on 443/6666, Azure equivalents) | 5 | 13 |
| Serverless egress: NCC + network policy (Full vs Restricted, implicit UC allow, listed FQDN, unlisted blocked/dry-run, NCC private endpoint still needs a UC/policy allow, boto3-in-UDF blocked) | 5 | 8 |

There are three ways in:
- **Learn: &lt;journey&gt;** in the feedback panel of every mapped question (63 of 114).
- **Watch the journey first** on mapped sequence questions, *before* you answer (5 of the 6 order questions). This counts as a hint and is tracked per journey. The game has no hint penalty, so it costs nothing.
- The **Journeys** library in the top bar, grouped by world. Each card shows a live thumbnail, the step and question counts, and a ✓ badge once you've completed it.

All journeys are open from the start, whatever worlds you've unlocked. They're study material, and gating them behind quiz stars would stop you watching one *before* you fly its world, which is exactly when it helps most. The Captain's Log has a **Holo-sim journeys** card with completed / total, a per-journey status (runs, first try) and Replay buttons. With reduced motion on, journeys show each step's end state: the trail is already drawn and the packet sits at its destination, with no travelling probes or pulses.

![DNS journey, step 3](screenshots/42-journey-dns-step3.jpg)

![Journeys library](screenshots/44-journeys-library.jpg)

Figures are `aria-hidden` (decorative); the concept text is plain text that screen readers read. With reduced motion on, figures are static: no travelling probes or flowing packets, and everything is revealed at once. The Continue button sticks to the bottom of the feedback panel, so a tall figure scrolls inside the panel instead of pushing Continue off-screen (desktop, iPad landscape and portrait).

**Keyboard:** <kbd>1</kbd>–<kbd>9</kbd> picks an answer, <kbd>Enter</kbd> locks in or continues, <kbd>Esc</kbd> pauses (the **‹ Map** button in the mission bar does the same, and the pause menu's *Abort to map* takes you back to the galaxy map), <kbd>M</kbd> mutes all sound, <kbd>N</kbd> turns music on or off.

**Your ship.** The same inline-SVG ship appears on the title, the galaxy map, in every mission, in journeys, in the debrief and in the Repair Bay hangar. It always shows your current tier and carries a small Databricks mark on the dorsal wing. On the galaxy map, the worlds whose questions are mostly Databricks networking (Mars Colony, Asteroid Belt and Deep Space) carry the same mark, on a haloed badge at the planet's right shoulder that stays clear of its name and stars.

| What you see | What it means |
|---|---|
| **Mission panel** (left column on desktop; a strip above the question on iPad) | Hull integrity (= lives), the shield bubble, afterburner (= streak) and the modules hit this mission. The panel never covers the question. |
| **Correct answer** | Thruster boost and a shield shimmer. Streaks lengthen the engine flame, and 3+ in a row lights the afterburner and speed lines. |
| **Wrong answer** | An impact flash, a small shake (off with reduced motion), and damage on the **module for that question's topic**. One hit cracks and sparks it; a second makes it smoke. Damage accumulates through the mission. |
| **Hull at 0** | Power-down: lights flicker off, the engines die, the shield collapses and the ship tumbles under an alarm tint. Then the debrief, headed *Ship disabled*, shows the wreck. |
| **Debrief** | "N sent to Repair Bay" shows those modules taking damage, one by one. |
| **Repair Bay** | The ship docked in a hangar, with a labelled callout per damaged module (e.g. "NAT Thruster · 2 parts · bay 1"). A repair run welds the module of each question you get right. A fully repaired ship shows *All modules nominal*. |

Topic → module: DNS + hybrid DNS → DNS Antenna · TLS + proxies → TLS Comms Array · CIDR → Subnet Nav Computer · routing + OSI → Routing Core · NAT → NAT Thruster · firewalls + ingress → Firewall Shield Emitter · ports + TCP/UDP → Port & Protocol Valves · load balancing → Load-Balancer Gyro · hybrid links → Hybrid Link Dish · endpoints + all Private Link/PSC → PrivateLink Conduit · AWS/Azure/GCP VPC → VPC Hull Plating · planes + SCC → Control-Plane Reactor · serverless + egress → Serverless Engine · scenarios → Command Bridge. Topics added later land on the hull. A module's severity follows the worst Leitner bay among its questions (bay 1 smoking, 2–3 cracked, 4–5 scorched).

**Upgrades** are cosmetic and come from total stars: Scout (0★), Cutter 3★ (hull plating), Frigate 7★ (stabilizer fins), Cruiser 11★ (twin nacelles + plasma-gold engines), Flagship 15★ (gold trim, wingtip pods, ion halo). Each world cleared (1★+) adds a hull decal in its colour. The **Hangar** card in the Repair Bay shows your class, the next upgrade and what unlocks it, your decals, and how many modules you've fully repaired. The ship is decorative to screen readers; hits, welds, repairs, the power-down and upgrades are announced in a polite live region.

**Music and sound.** Everything is synthesized in the browser with WebAudio. There are no audio files, so it works offline from `file://`. The music is generated live: slow pads, a soft drone, a sparse bell melody or a gentle arpeggio, with reverb and delay. Because it's generated beat by beat, it never loops back to a seam.

| Where | Mood |
|---|---|
| Title, galaxy map, Repair Bay, Captain's Log, debrief | **Calm**: slow D-major pads and occasional bells |
| Missions, training sims, repair runs | **Focus**: A-minor pads, a soft arpeggio and a gentle pulse |
| World 6 boss | **Tension**: E-phrygian pads, a detuned drone and a heartbeat pulse |
| Clearing a level (1★ or better) | A short **victory sting**, then back to calm. Launching the next mission cuts it short. |

Moods crossfade when the screen changes. The music dips briefly under sound effects, and stays lower for a couple of seconds after a wrong answer while you read the explanation.

| Control | What it does |
|---|---|
| <kbd>M</kbd> or the speaker button | Mute all, music and effects together. Your music and SFX choices underneath are kept. |
| <kbd>N</kbd> | Music on or off. Turning music on with <kbd>N</kbd> also lifts a mute-all. |
| *Settings → All sound / Music / Sound effects* | A switch for each, plus a **volume slider** each for music and effects. |

Browsers block autoplay, so the music starts on your first click or key press (usually *Begin training*). A "Music on" toast appears once per visit. When the tab is hidden, the music fades out and audio is suspended; it comes back when you return. Settings are saved with your progress. Saves from before music existed keep their old mute setting and get music and effects switched on at the default volume.

On phones, every later tap or key press keeps trying to unlock audio until the browser actually runs it. On iPhone and iPad the game asks for a playback audio session, so the ringer/silent switch doesn't silence it. Safari 16.4+ does this through `navigator.audioSession`, set before any audio starts. Older iOS plays a looping silent `<audio>` element, but only while sound is wanted and the page is visible; it's removed on mute, when the page is hidden, or with music and effects both off. After a phone call, the lock screen or a back/forward navigation, the game resumes audio itself or on your next tap. If the browser still won't start sound about 1 s after a tap while music is on, a small **Tap for sound** chip appears under the top bar. The game never says "Music on" before audio is actually running.

**Accessibility:** contrast is tuned for a dark UI. If your OS has *reduce motion* turned on, the game respects it (no starfield motion, shake, or particles). You can override that in Settings. Reduced motion doesn't turn the music off. It softens the rhythmic pulse and the filter sweeps instead.

**Usage stats:** *Settings → Share anonymous usage stats* (on by default) lets the published game send gameplay events to Google Analytics. No personal data from the game is sent. Switch it off and nothing more is sent. See [Privacy](#privacy) for what is collected, including what Google adds on its own.

## Content

Questions live in data files, separate from the engine: `data/questions.js` holds worlds 1–6. The 114 networking questions come from two places: `source/networking_facts.md` (facts paraphrased from public Databricks, Microsoft, AWS and Google Cloud documentation, checked against the linked pages on 2026-11-22) and standard networking facts. Every question in a Databricks topic (`dbx-*`) carries the docs URL it was checked against and shows it as **Source** after you answer.

| World | Topics | Questions |
|---|---|---|
| 1 Launch Pad (Earth) | OSI/TCP-IP, TCP vs UDP, ports, DNS | 16 |
| 2 Low Orbit (Relay Ring) | CIDR math (AWS/Azure −5, GCP −4), routing, NAT, stateful vs stateless | 18 |
| 3 Moon Base | L4/L7 LBs, proxies, TLS, VPN/DX/ER, hub-spoke, endpoints, hybrid DNS | 18 |
| 4 Mars Colony | Control vs compute planes, SCC, AWS VPC, Azure VNet injection, GCP VPC | 23 |
| 5 Asteroid Belt | AWS PrivateLink FE/BE, Azure Private Link + browser auth, GCP PSC, NCC, network policies, IP ACLs, context-based ingress | 24 |
| 6 Deep Space (Boss) | 15 scenarios (11 multi-part, 35 graded steps) built from the worked scenarios in `source/networking_facts.md` | 15 |

## Adding questions or a level, no code changes needed

1. A level is a data file that calls `ONA.registerLevel(level, questions)`, for example a bonus world:

   ```js
   (function (root) {
     'use strict';
     root.ONA.registerLevel({
       id: 7, key: 'bonus-cidr', name: 'Bonus: Subnet Sprint', body: 'Relay Beacon', art: 'beacon',
       bonus: true, accent: '#b794f6', subtitle: 'Bonus · extra CIDR practice',
       map: { x: 1330, y: 120 },                       // in the map's 1600×900 viewBox
       briefing: [{ who: 'vega', text: 'Extra practice, Cadet. Quick subnet math.' }]
     }, [ /* question objects, see step 2 */ ]);
   })(typeof window !== 'undefined' ? window : globalThis);
   ```

   Bonus worlds don't count toward the 18-star total or the ship upgrades.
2. Add question objects, using the schema documented at the top of `data/questions.js`:

   ```js
   { id: 'b-cidr-27', topic: 'cidr', difficulty: 1, type: 'numeric',
     prompt: 'How many total addresses are in a /27?', answer: 32, unit: 'addresses',
     calc: { kind: 'total', prefix: 27 },               // optional: the validator recomputes it
     explain: '2^(32−27) = 32.' }

   { id: 'b-pl-1', topic: 'dbx-pl-aws', difficulty: 2, type: 'mc',
     prompt: '…', choices: ['…', '…', '…', '…'], answer: 1,
     explain: '…', source: 'https://docs.databricks.com/aws/en/…' }   // required for dbx-* topics

   // citing a non-docs source: `source` is the citation text, `docs` the matching docs URL
   // (or an array: one per cloud the question covers, e.g. docs: [S.AWSPL, S.AZPL])
   { id: 'b-x', topic: 'dbx-egress', …, source: 'Your own notes, serverless egress',
     docs: 'https://docs.databricks.com/aws/en/security/network/serverless-network-security/network-policies' }
   ```

   Types: `mc`, `multi`, `numeric`, `order` (author the items in the correct order; the game shuffles them), `diagram` (nodes, links, and the id of the broken node), and `multipart` (`parts: [...]`). New topics go in `ONA.TOPICS` in `questions.js`. Mark them `dbx: true` if they need a source URL.
3. Map each new question to a concept figure in `data/concepts.js`: `id: { fig, params, concept }`, plus optional `parts: [{ fig?, params?, concept? }]` per scenario step. The figure ids and their params live in `ONA.explainers.FIGURES` (`js/explainers.js`); open `tests/figures.html` in a browser to see every figure as mapped (`?samples=1` for the library defaults, `?only=cidr,nat` to filter, `?motion=reduce` for the static version).
4. Optionally map it to a journey: add its id to `JOURNEY_MAP` in `data/journeys.js`. To add a journey, append one to `ONA.JOURNEYS` there. The schema is at the top of the file: zones, nodes with a `body` and tooltip `info`, 4–9 steps each with narration, a packet callout and a travel (`from`/`to`/`via`, `back`, `blocked`) or a concept `figure`, and one `check` question.
5. Run `node tests/validate_questions.mjs`. Once the level has at least one question, the beacon on the galaxy map unlocks.

To add a whole new world, save a data file like the example in step 1 (say `data/bonus_cidr.js`) with a new numeric `id` and `map: {x, y}`. Then add a `<script>` tag for it in `index.html` and add the file to `DATA_FILES` in `tests/validate_questions.mjs`.

## Accounts

Sign-in, cloud save and the leaderboard are optional and stay **hidden unless `js/backend-config.js` holds the project's two public Neon URLs** (it now does: the main branch of the owner's project, US East `aws-us-east-2`). Guests are never asked to sign in unless they open the sign-in or Leaderboard screens. With the live config, the game checks for an existing session at load (`GET {auth}/get-session`) and asks for the board when the Leaderboard opens; a guest's answers and progress are never sent. The design (Option A in the backend research plan) works like this:
- **Sign-in:** the static site signs players in with **Neon Auth** (managed Better Auth). **Google** is live; **GitHub is planned** (the adapter supports it, and it goes into `providers` once its OAuth app is configured).
- **Data:** it reads and writes through the **Neon Data API** with the player's JWT, calling RPC functions only.
- **Security:** players hold no table privileges at all, only EXECUTE on a few `SECURITY DEFINER` functions that touch the caller's own rows. Postgres **row-level security** stays on every table as defence in depth. Leaderboard numbers are derived on the server from the stored save, never claimed by the client. There's no server of our own and no secret in the frontend.
- **Schema, RLS and setup:** see [`db/README.md`](db/README.md).

| | |
|---|---|
| ![Leaderboard: your rank under a pseudonym, the Show me toggle, and the top pilots with stars, worlds and XP](screenshots/49-leaderboard.jpg) | ![Leaderboard on an iPhone](screenshots/mobile/12-leaderboard.jpg) |
| ![First sign-in: the generated public name, re-roll, real-name option, leaderboard toggle, download / sign out / delete](screenshots/48-welcome-pseudonym.jpg) | ![Leaderboard with the blank config: coming soon](screenshots/46-leaderboard-coming-soon.jpg) |

**What the player gets:**
- **Sign in** sits in the top bar on wide screens, in *Settings → Pilot account* everywhere, and on the Leaderboard screen. Sign-in survives reloads (session restore). **Sign out** keeps this device's progress, and you can tick **Also clear this device** for a shared computer.
- **A public name.** The first sign-in generates a **space pseudonym** (for example *Captain Nova Vega* or *Lieutenant Quasar-7*). It's random rather than derived from the account, you can re-roll it, and it comes from curated word lists that the tests check combination by combination. *Show my name as* can switch to the provider's name instead. The pseudonym is the default everywhere, and the email address is never shown or stored in public data.
- **The leaderboard** (top bar on wide screens, the galaxy map's button on phones) ranks all-time XP, and also shows stars and worlds cleared. It lists the top 50 plus *your rank*. **Show me on the leaderboard** is on by default under the pseudonym, and you can turn it off in one tap. Guests can't view the board yet: `app.leaderboard()` is granted to `anonymous`, but the Neon Data API requires a bearer token, so today a guest gets `401` and sees a sign-in prompt instead of the board. Showing the board to guests needs a Neon Auth anonymous token (`GET {auth}/token/anonymous`), a follow-up. The board is fetched only when the screen opens and is cached for 60 s, with no polling, so Neon can scale to zero.
- **Your data:** *Settings → Pilot account* has **Download my data** and **Delete account**. There's also an in-game **Privacy** note and [`privacy.html`](privacy.html).

**Cloud save and sync:**
- **Local first.** `localStorage` stays the source of truth while playing. An answer only bumps a local change counter.
- **When it syncs:** at **session boundaries**: sign-in, reload, a world or journey finished, page hidden (one `keepalive` write), and coming back online.
- **Dirty tracking:** a sync records which local change it uploaded, so an answer given while an upload is in flight stays dirty and goes up at the next boundary. The leaderboard refresh is tracked separately: if it fails (offline, rate limit), it's retried at the next boundary even when the save has nothing new.
- **First sign-in:** guest progress that no account owned yet is uploaded if the cloud is empty, or merged with the cloud save.
- **Merge** (`ONA.store.merge`): neither device loses progress, and syncing the same save again never double counts.
  - **Cumulative counters add up across devices:** XP, each question's seen / correct / wrong / earned / possible / time, level plays, journey runs and hints, and ship repairs. The save carries a small per-device ledger (`dev`, keyed by a random browser id in `bna.v2.device`). Each device's entry holds only what that device earned, the merge takes the max per device per counter, and the totals the game shows are the sum. For example, if two devices start from a shared 100 XP and one earns 50 while the other earns 60, both show 210 after syncing, however often they sync.
  - **Best-of fields take the max:** level best stars / score / accuracy, best streak, ship tier. A question's box / due come from the newer attempt.
  - **Journeys:** the first date is the earliest, the latest date the latest.
  - **Sessions:** united by their immutable (id, ts) and capped at 200.
  - **Settings:** stay per device.
  - **Migration (pre-ledger saves):** a save without a ledger can't be split by device, and two such copies may hold the same progress. This covers every guest or v1-imported save, and anything written before the ledger existed. Such saves are never added up. At their first merge, they're reconciled **once** into a single shared `baseline` ledger entry, using the old rule: each counter takes the max, and questions, levels and journeys are united. Only changes made after that are credited to a device and add up from then on. If the cloud is empty, the local totals become the baseline exactly.
    - Two identical copies of 100 XP stay at 100.
    - Two copies that diverged from a shared 100 (150 and 160) reconcile to 160, so the baseline isn't counted twice.
    - Guest progress merged into an existing cloud save follows the same max rule, so independent guest play on a second device can be under-counted. It's never double-counted.
- **Account switching:** the device remembers which account its save belongs to (`bna.v2.owner`, kept across sign-out and account deletion). If a *different* account signs in on the same device, the local save is never merged into it or uploaded as it. It's kept as a local backup (`bna.v2.progress.backup`), and the device adopts that account's cloud save, or starts fresh if it has none.
- **Concurrent writes:** saves are compare-and-swap on a `rev` counter, so a concurrent write from another device is merged and retried.
- **Offline:** play carries on, and sync catches up at the next boundary. A cloud save from a newer game version is never overwritten (the player is asked to reload).

**Config** (`js/backend-config.js`, public values only):

```js
var BACKEND_CONFIG = {
  neonAuthUrl: 'https://ep-damp-tree-bdzlfcn7.neonauth.c-8.us-east-2.aws.neon.tech/neondb/auth',  // Neon console → Auth → Auth URL (main)
  dataApiUrl:  'https://ep-damp-tree-bdzlfcn7.apirest.c-8.us-east-2.aws.neon.tech/neondb/rest/v1', // Neon console → Data API → API URL (main)
  providers: ['google']   // add 'github' once its OAuth app is configured in Neon Auth
};
```

Blank both URLs (`''`) to hide the account feature again. The tests never use this file's values: `tests/smoke_browser.mjs` forces a blank config on every page and blocks all Neon hosts (`tests/neon_hosts.mjs`), and the unit tests run in a sandbox with their own config and a `fetch` that rejects.

**Try it without Neon:** add `?backend=mock` to the URL (for example `index.html?backend=mock`). A local fake backend (`js/backend/mock.js`) with the same interface keeps a fake database in `localStorage`, seeds a few rival pilots, and never touches the network. The game labels it "Mock backend (dev)". The tests use the same adapter.

**Code:**

| Path | What it does |
|---|---|
| `js/backend/backend.js` | Picks the adapter. Holds the adapter contract and the score clamps (`LIMITS`, mirrored in SQL). |
| `js/backend/neon.js` | The Neon adapter, written against the documented HTTP endpoints, with no SDK and no build step. |
| `js/backend/mock.js` | The fake. |
| `js/account.js` | Session, sync, profile, leaderboard cache. |
| `js/account-ui.js` | Top-bar button, Pilot account panel, sign-out / delete flows, privacy note. |
| `js/leaderboard.js` | The Leaderboard screen. |
| `js/identity.js` | Pseudonyms and the public-name rules. |

### Phase 0 checklist

The Neon adapter was written without a Neon account. Check each item against the real project, on a dev branch first; each is marked `VERIFY (Phase 0)` in `js/backend/neon.js` and `db/migrations/001_init.sql`.

**Status (2026-12-12):** items 6 and 7 are done on both branches (see [`db/README.md`](db/README.md#status-on-the-real-project)), and item 4's schema/headers part is confirmed. Items 1–3 and 8 need a real sign-in in a browser and are still open; item 5 is answered (no token → `401`) with a follow-up. Found so far:
- A Data API request **without a JWT is rejected** (`401`, `PGRST302`), so guests have no token for `leaderboard()` and see the sign-in prompt (item 5). Fetching Neon Auth's anonymous token (`GET {auth}/token/anonymous`) for guests would be a follow-up.
- The `401` answer carried `access-control-allow-origin: *`. Re-check CORS with a signed-in request (item 4).

1. **Endpoint paths.** Confirm `POST {auth}/sign-in/social` returns `{ url }` for the redirect, and that `GET {auth}/get-session`, `GET {auth}/token` (a JWT for the Data API) and `POST {auth}/sign-out` work from `https://kritisen.github.io`.
2. **Session after the OAuth redirect.** Find out whether Neon Auth returns a `neon_auth_session_verifier` (or similar) query parameter that must be exchanged once. `neon.js` passes it to `get-session` and strips it from the URL.
3. **Safari (macOS and iOS), Chrome and Firefox (strict).** Check that the session survives a reload and a browser restart. The Neon Auth session is cross-site from `github.io`: if the cookie is blocked and there's no bearer token (`set-auth-token` header), use PLAN.md Option B (custom domain + first-party proxy).
4. **Data API settings.** Schema `app` must be exposed, the `Accept-Profile`/`Content-Profile: app` headers must work, and CORS must allow `https://kritisen.github.io` and nothing else.
5. **Anonymous access.** Checked: a call without a token is rejected (`401`, `PGRST302`), so guests see "Sign in to see the fleet rankings". Still open: anonymous tokens for guests (`GET {auth}/token/anonymous`).
6. **Database names.** Confirm the role names `authenticated` / `anonymous`, `auth.user_id()`, and the `neon_auth` table layout used by `export_my_data()` / `delete_my_account()`.
7. **RLS from SQL.** Run `db/test_rls.sql` on the dev branch and expect `ALL RLS CHECKS PASSED`. It needs `auth.user_id()` to honour `request.jwt.claims`; if it doesn't, run the same checks through the Data API with two test accounts.
8. **Rate limiting.** Check whether Neon Auth's own rate limiting is on.

**What the owner hands over from Neon:** public URLs only.
- the **Auth URL** of the main branch → `neonAuthUrl`
- the **Data API URL** of the main branch → `dataApiUrl`
- for testing first, the dev branch's two URLs, used locally only

Never hand over a connection string, API key, OAuth client secret or password. OAuth client secrets live only in the Neon console.

## Tests

```sh
node tests/validate_questions.mjs   # question-bank gate (no deps)
node tests/unit_store.mjs           # store unit tests: Leitner, partial credit, migrations, audio settings, moods, ship modules + tiers
node tests/unit_analytics.mjs       # analytics unit tests: no-op without an id / over file:// / with GPC or DNT / switch off, consent, param shapes
node tests/unit_account.mjs         # accounts: pseudonyms + word lists, merge properties, earlier-save import, blank config = guest game,
                                    #   mock adapter contract, Neon adapter request shapes (fake fetch), two-device sync, leaderboard HTML
node tests/smoke_browser.mjs        # headless Chrome: plays missions, checks the ship, dialog a11y and music, fails on console errors
                                    #   --no-shots to skip screenshots, --shots-only 34,39 for a subset
                                    #   --mobile-only for just the phone pass, --mobile-audit to report without failing
                                    #   --account-only for just the accounts pass
db/run_local_tests.sh               # the SQL migration (applied twice) + db/test_rls.sql on a throwaway local Postgres (no Neon)
```

The smoke run's accounts pass (`accountPass`) covers:
- **Blank config:** no Sign in button, no Pilot account section, and the Leaderboard shows "coming soon".
- **Mock backend:** with `?backend=mock`, it plays a mission as a guest and signs in with Google through the real buttons. It checks the generated pseudonym (not the provider name or email), then re-rolls it, switches to the real name and back, and hides from and rejoins the board.
- **Sync and restore:** it finishes a second world (the cloud save's `rev` must go up), reloads (session and name must be restored), and signs out keeping the device's progress. Then it views the board as a guest.
- **Layout:** phone checks of the map button, the Leaderboard and Settings, both signed in and as a guest. The top bar must show no overlaps or wrapped labels at 12 widths, from 1920 to 601 px.
- **Network:** the run fails if any request leaves the machine (no Neon, no CDN; Google hosts stay blocked and counted separately).

`validate_questions.mjs` checks:
- unique ids
- required fields (prompt, answer, explanation, topic, level, difficulty)
- answer indexes are within range
- multi-select answers have no duplicates
- `order` answers are the identity permutation
- diagram answers are real nodes
- every numeric answer with a `calc` gets recomputed from first principles: totals, usable IPs after reserved addresses, AWS 2-IPs-per-node, Azure 1 IP per node per subnet, minimum prefix, and the containing block
- every `dbx-*` question has a `docs.databricks.com` or `learn.microsoft.com/…/azure/databricks` URL (in `source` or `docs`)
- fundamentals questions set in a Databricks context (any question whose text names Databricks) follow the same Databricks-docs and per-cloud rules as the `dbx-*` topics, and the run prints how many questions per world are Databricks-framed (see `source/databricksify_changes.md`)
- **one Databricks docs URL per cloud the question is about**, and none from a cloud it isn't about. The clouds come from the topic plus every cloud named in the prompt, explanation, or correct answers (distractors don't count). So a question comparing AWS and Azure needs an AWS URL and an Azure URL. `docs` can be an array for this; supporting non-Databricks references such as the Azure NAT Gateway page are allowed too. Set `cloud: 'any'` for cloud-neutral concepts, or `cloud: ['aws', 'azure']` to state the clouds explicitly.
- each main level has ≥15 questions and the boss has ≥5 multi-part scenarios
- every question maps to a concept figure that exists in the library, with params that match the figure's schema (types, enums, ranges, IPs, CIDR routes, unknown keys rejected), and has 1–3 sentences of concept text that isn't a copy of its explanation; per-step overrides are checked too
- every figure, sample and mapping renders without throwing, as balanced, `aria-hidden` SVG with no `NaN`/`undefined`, and every library figure is used by at least one question
- journeys: unique ids and a real world for each; nodes have a known body, in-scene coordinates, a label and tooltip text; 4–9 steps, each with a title, 1–3 sentences of narration and a packet callout with `[label, value]` fields; every `from`/`to`/`via`/`hl`/badge reference is a real node; figure steps pass the figure's param schema; the check has 3–4 unique choices, a valid answer and an explanation. Every step's scene is rendered and must be well-formed. `JOURNEY_MAP` only references real journeys and questions, no question maps to two journeys, and every journey has questions

`smoke_browser.mjs` needs a local Chrome (pass `--chrome <path>` if it isn't in the default location). It opens the game over `file://` using a throwaway profile. Its music checks:
- no AudioContext exists before the first gesture, and the first <kbd>Enter</kbd> creates a running one with calm music and the "Music on" toast
- the moods switch correctly: focus in missions, tension for the boss
- <kbd>N</kbd> and <kbd>M</kbd> toggle the right buses, the settings persist, and the volume slider drives the music bus
- a hidden tab suspends audio and a visible one resumes it
- the output is metered after the limiter: it must be audible and never clip (peak < 1.0)
- starfield frame pacing with music is no worse than without it
- the scheduler tick stays cheap, a victory sting fires, and faded mood decks and voices are disposed (no node leak)

Its ship checks:
- the ship renders in every mission, is `aria-hidden`, and never overlaps the question (desktop, iPad landscape, iPad portrait)
- a wrong answer adds a damage class to a module and announces "Hit: … Hull 2 of 3."; the shield bubble drops with each hull point
- losing every hull point plays the power-down (alarm tint, disabled ship) **before** the dialog, then a *Ship disabled* debrief with the wreck
- the Repair Bay hangar shows exactly the damaged modules from the bay (ship, callouts and list); a correct repair-run answer welds its module
- with all stars the hangar, galaxy map and mission ship all show the top tier with 6 world decals; a 3-answer streak lights the afterburner

`unit_store.mjs` also covers the ship: every topic maps to exactly one module, missed questions become damaged modules with bay-based severity, tier thresholds, decals, and the ship-record migration (old saves start at their earned tier; corrupt records are coerced).

Its concept-figure checks:
- every figure (library samples plus every question and step mapping, 179 renders) parses as SVG, is `aria-hidden` and has a real size, with no exceptions
- a wrong answer on "How many layers does the TCP/IP model have?" opens the `layers` figure; the DNS, CIDR, Private Link, NCC and network-policy figures show for their questions; a right answer leaves the block collapsed
- a scenario step override switches figure, and Repair Bay runs show the block too
- Continue stays on screen on desktop, iPad landscape and iPad portrait
- under reduced motion, figures have no probes or flowing dashes and are fully revealed

Its phone checks (`tests/mobile_checks.mjs`, at 375×667, 390×844, 412×915 and 844×390 with touch emulation) cover every screen: title, galaxy map, briefing, each question type, feedback, debrief, journey player and library, Repair Bay, Captain's Log and Settings. On each one:
- there is no horizontal page overflow, nothing visible past the viewport edge, and sideways scrolling only where it's designed in (map, diagrams, figures, prefix table)
- the key controls are on screen and at least 44×44 px, and so is every other visible tap target (buttons, links, toggles, sequence rows, Journey dots); nothing is clipped at the screen edge except inside a designed scroll frame
- the ship never covers the question or the feedback
- on the 375 px iPhone SE, **every one of the 114 questions** is drilled: the question (stem, choices, steps or diagram) and, after a wrong answer, the feedback panel (explanation, the Learn button, the open concept figure), for each step of a multi-part scenario. None may cause page overflow or unexpected sideways scrolling, or push content past or clip it at the screen edge (missions shuffle their questions, so the fixed screens above only ever see a few)
- the numeric field uses `inputmode="numeric"`, is at least 16 px (so iOS doesn't zoom), and sits in the upper half once focused; when the keyboard opens (a stubbed `visualViewport` shrinking to 34% of the screen plus a `resize` event) it moves up above the keyboard
- a real touch drag moves a sequence step and ▲ moves it back
- diagram nodes are at least 32 px across, the journey stage fills the width, and no keyboard hints show on touch
- the top-right ☰ menu: ☰ and both items are 44×44 px and on screen; the open menu fits the width (no sideways scroll), sits below the top bar (clear of the notch) and covers no top-bar button; tapping Repair Bay or Captain's Log opens it and closes the menu, and a tap outside closes it
- on the galaxy map, the tracks banner names both tracks, fits the width, sits above the map (never over it, the Leaderboard button or the mission card), its **Start Databricks track** button is 44 px and on screen, and tapping it selects World 4 with focus on Launch. With Free roam off on a fresh save, the jump still selects the locked World 4, and the card's **Turn on Free roam** button is focused, on screen and at least 44×44 px (that screen also gets the full layout and tap-target checks)

Its desktop menu check (`menuPass`, 1440×900) checks that the top bar keeps exactly Galaxy map, Journeys and Leaderboard, that ☰ has `aria-haspopup="menu"` and the right `aria-expanded`, and that the badge and dot follow the parts due. By mouse, it opens each screen from the menu and an outside click closes it. By keyboard, <kbd>Enter</kbd>, <kbd>Space</kbd> and <kbd>↓</kbd> open it on the first item, <kbd>↑</kbd>/<kbd>↓</kbd> wrap without changing the selected world, <kbd>Tab</kbd> moves and then closes it, and <kbd>Esc</kbd> closes only the menu (the screen stays, focus goes back to ☰). With the menu closed, <kbd>Esc</kbd> still goes back to the map. Then the top bar is checked again at all 12 widths.

Its desktop map-tracks check (`trackPass`, 1440×900) checks the banner text and the official mark asset, the two labelled map bands, that the map starts below the banner, the Databricks badge on worlds 4–6 only (at least 36 map units and 20 px, the official path in Lava, clear of each planet's mission number, name and stars, and, with the ship parked at each of those worlds in turn, the badge and its halo never touch the ship), the jump by click and by real <kbd>Tab</kbd> presses + <kbd>Enter</kbd> (World 4 selected, ship there, focus on Launch, one `track_jump`; a second <kbd>Enter</kbd> starts World 4), and the Free roam-off path (World 4 locked, **Turn on Free roam** focused; it unlocks World 4 and logs one `settings_change`). It runs on a scratch save and restores the player's afterwards.

Its phone audio check (`mobileAudioPass`, 390×844) is driven by taps, apart from a few checks explicitly labelled as hardware-keyboard <kbd>N</kbd>:
- with `navigator.audioSession` stubbed and the AudioContext constructor spied on, the session type is already `playback` at load and before the context is constructed or resumed
- the first tap gets a running context with music, the unlock listeners remove themselves, and "Music on" shows exactly once
- a stuck context shows the 44 px **Tap for sound** chip with no "on" claim, and tapping the chip fixes it
- muting (tap) and music off (Settings toggle, tap) never show the chip, and turning them back on resumes audio
- coming back from hidden while `resume()` never settles re-arms the gesture unlock in the same tick
- a stubbed `interrupted` state re-arms, asks to resume and shows the chip; leaving it disarms and hides the chip
- `pageshow` resumes audio. This is a handler-level check: a dispatched event, not a real back/forward restore
- the old-iOS silent loop (forced on in Chromium) exists only while sound is wanted and the page is visible. It's removed when the page is hidden, on mute, and with music and SFX both off. It recovers from a refused `play()` (the chip stays until a tap fixes it, and there's no "Sound on") and from an OS pause
- a "Sound on" or "Music on" check that is still pending stays silent after a mute or music-off that came after it

Headless Chromium can't reproduce the iOS silent switch, a real call or lock-screen interruption, or Safari refusing autoplay, so check those on a real device.

It saves 10 of those shots to `screenshots/mobile/` (plus `13-galaxy-map-tracks-se`, the iPhone SE galaxy map right after the Databricks-track jump) and the rest to `screenshots/mobile-all/` (gitignored).

Its journey checks:
- every journey opens (overlay is its own layer, `#app` inert, boss clock flag set), steps through with <kbd>→</kbd> (each step draws a scene, a packet callout and narration), reaches its check question and closes cleanly with <kbd>Esc</kbd>
- the DNS journey end to end: launched from the order question's **Watch the journey first** button, Next button + arrow keys, node scan tooltip, autoplay on/off, replay, back; a wrong check answer records nothing, the right one records the completion (+40 XP, hint counted); Finish returns to the still-unanswered question; the feedback panel then offers **Learn: DNS resolution**
- the library lists all 10 journeys grouped by world with the completed badge, Launch opens a journey, and the Captain's Log card shows 1 / 10 completed
- iPad portrait layout keeps Next on screen; reduced motion drops the travelling packet and draws the trail statically

`unit_store.mjs` also covers journeys: XP on the first completion only, replays and first-try tracking, hint counts, persistence across reloads, migration of saves from before journeys, coercion of corrupt journey data, and export/import/reset.

Its analytics checks:
- every request is classified by its parsed hostname against a broad list of Google domains, subdomains included (`tests/google_hosts.mjs`: google.com and country domains, googletagmanager, google-analytics, doubleclick, googleadservices, googlesyndication, gstatic, googleapis, ...). The same hosts are blocked at the network layer, and the run fails on even one request. `GA_ENDPOINT=<url prefix>` adds an extra endpoint to watch.
- the Settings switch must default on, save off and save on again
- the game is also served once over `http://` from a throwaway local server that forces the id empty (whatever `js/analytics-config.js` holds). `ONA.analytics.status()` must be `no-id`, with no `dataLayer` and no Google script.
- with a spy on `track()`, one full mission plus one journey must give exactly one `game_start`, `world_start`, `world_complete` and `journey_open`, one `journey_complete`, and one `question_answered` per question. None fire twice.
- real-id probe, nothing sent: over `file://` the shipped config does nothing (status `file`, no `dataLayer`, no script). Over `http://` with the shipped config (a test id if it's blank), the browser tries to load gtag exactly once. That one request is blocked in the browser (`Network.setBlockedURLs`) and never answered. Exactly one clean `page_view` is queued, and the game keeps working.

`unit_analytics.mjs` runs `js/analytics.js` in a sandbox and checks that:
- the config file holds one `GA_MEASUREMENT_ID` assignment, empty or a valid `G-` id. The shipped id loads over https and stays off over `file://`, and an empty or malformed id is a complete no-op. Tests never depend on the shipped value.
- `file://`, Global Privacy Control and Do Not Track each turn analytics off
- with an id over http(s) there is exactly one async gtag script, the ad consent types are denied before `config`, and `page_location` has no query string or hash
- the automatic page view is off (`send_page_view: false`). Exactly one explicit `page_view` goes out, with a clean location, the fixed title and an empty referrer, and the real referrer and title appear nowhere. There is no page view at all when analytics is off for any reason.
- the Google host classifier catches unlisted subdomains (e.g. `region1.google-analytics.com`, `www.google.com/g/collect`) and doesn't flag look-alikes (`notgoogle.com`, `google.com.evil.example`)
- switching it off pushes `analytics_storage: denied` and stops every event; a save with it off never loads gtag
- a blocked script or a broken `dataLayer` never throws
- only listed params survive: small ints, booleans and identifier tokens, with free text dropped
- every real topic, question type and journey id passes as a token
- every `track()` call site uses a listed event

## Layout

```
index.html            screens + script tags (classic scripts so file:// works)
css/style.css         all visuals; system fonts only
css/explainers.css    Concept block + concept-figure styles (incl. reduced motion)
css/journeys.css      holo-sim overlay, space-object scene art, library + Captain's Log card
data/journeys.js      10 journeys (scenes, steps, packets, check questions) + question → journey map
js/journeys.js        journey engine: overlay, scene renderer, controls, keyboard, library, log card
data/questions.js     levels, story dialog, topics, mini diagrams, 114 questions, registerLevel()
data/concepts.js      question → concept figure + params + concept text (all 114)
js/explainers.js      34 parameterised, animated SVG concept figures + param schemas + feedback block
js/util.js store.js   helpers; localStorage progress, Leitner, derived stats, export/import
js/brand.js           the official Databricks mark (same path as assets/databricks-mark.svg) for use inside SVGs
assets/               databricks-mark.svg, the official Databricks symbol (local file, no runtime fetch)
js/ship.js            the player's ship: topic→module map, tiers + decals, SVG renderer, mission controller, hangar scene
js/audio.js           WebAudio context + buses (master/music/SFX), limiter, ducking, hidden-tab suspend, synth SFX
js/music.js           generative music: lookahead scheduler, calm/focus/tension moods, victory sting, reverb/delay
js/starfield.js fx.js parallax canvas starfield, warp, danger tint; particles, shake, flashes
js/art.js             hand-drawn SVG planets, ship, commander portraits, icons
js/diagram.js charts.js  network diagrams; radar/line/bar charts
js/game.js main.js    game controller and boot
js/analytics-config.js  GA_MEASUREMENT_ID: the published site's GA4 stream (blank = analytics off)
js/analytics.js       GA4 usage events (no personal data): track(name, params), privacy checks, Consent Mode, one clean page_view
js/backend-config.js  accounts: the Neon Auth URL + Data API URL (public values; blank = accounts hidden)
js/backend/           adapter selection + contract + score clamps (backend.js), Neon adapter (neon.js), local fake (mock.js)
js/account.js         sign-in state, session restore, cloud-save sync + merge at session boundaries, profile, leaderboard cache
js/account-ui.js      top-bar Pilot ID button, Settings → Pilot account panel, sign-out / delete / download, privacy note
js/leaderboard.js     Leaderboard screen (top 50 + your rank, the Show me toggle, coming-soon / guest states)
js/identity.js        space pseudonyms (curated word lists) and the public-name rules
db/                   Neon SQL: migrations/001_init.sql (tables, RLS, RPCs), test_rls.sql, local test harness, README
privacy.html          privacy note (accounts, leaderboard, export / delete, processors)
tests/                validator, unit tests, headless smoke test (+ google_hosts.mjs request classifier), figures.html (concept figure gallery)
source/networking_facts.md  the docs-checked facts behind the question bank
screenshots/          README images (the smoke test writes all its shots here; extras are gitignored); mobile/ = phone set
MOBILE_AUDIT.md       phone audit: what was wrong before the mobile pass and what changed
```

## Privacy

The game handles two kinds of data, each covered below: **optional accounts** (sign-in, cloud save, leaderboard; only for players who sign in) and **anonymous usage stats** (Google Analytics; everyone, unless switched off, blocked by GPC/DNT, or declined in the EU/UK prompt). They are never linked.

The short version for players is [`privacy.html`](privacy.html), published at https://kritisen.github.io/brickonaut-networking-academy/privacy.html (linked from the usage-stats card, *Settings → Pilot account* and the Leaderboard). The game also shows an in-game **Privacy** note.

### Accounts, cloud save and the leaderboard

Everything below applies only once the backend is configured (see [Accounts](#accounts)) and only to players who sign in. Guests keep everything on their device. The only account requests a guest's browser makes are the session check at load and the leaderboard request when that screen opens (answered `401` today); neither carries game data.

**What's stored for a signed-in player:**
- **Account:** the account id, plus the name and email the provider (Google today; GitHub once enabled) shares. Neon Auth keeps these to sign the player in. The email is never shown in the game, never published, and never copied into game data.
- **Cloud save:** one snapshot of the save, the same JSON as *Export JSON*, plus the per-device ledger (keyed by random browser ids that identify nothing else).
- **Public profile:** the generated pseudonym, the *Show me on the leaderboard* choice, and the provider name **only while** the player chooses to show it.
- **Leaderboard entry:** XP, stars, worlds, answers and journeys, all derived by the server from the stored save. Answers and journeys exist only for the server's plausibility clamps and are never shown.

**What other players see:** only the public name, XP, stars and worlds, and only while *Show me on the leaderboard* is on. It's on by default, under the pseudonym, and can be turned off in one tap. `app.leaderboard()` returns those fields and nothing else.

**Export and delete:**
- *Download my data* (`app.export_my_data()`) returns what the game's database holds for the account:
  - the Neon Auth user record (without the avatar URL)
  - linked providers (provider and date, no OAuth tokens)
  - session metadata (never the session token)
  - the profile, the cloud save and the leaderboard entry

  It does not include data held by Google or GitHub, or Neon's restore history.
- *Delete account* removes the account, the cloud save, the profile and the leaderboard entry (`app.delete_my_account()`).
- Deleted data can remain in Neon's point-in-time-restore history for the project's restore window.
- Signing out keeps this device's progress unless the player ticks *Also clear this device*.

**Processor:** Neon (Postgres, Neon Auth) stores the account data in its **US East** region (`aws-us-east-2`), as named in `privacy.html` and the in-game privacy note. Google (and GitHub once enabled) act only as identity providers.

**No analytics link:** account data is never sent to analytics. No user id, name or email goes to Google Analytics, and signing in changes nothing about which events are sent.

**Tokens on this device (threat model):**
- **The Data API JWT** (about 15 minutes) lives **in memory only**. It's refetched 60 s before it expires and dropped on any 401/403.
- **A bearer session token** is kept in `localStorage` (`bna.v2.auth.bearer`) only if Neon Auth hands one out instead of a cookie (Phase 0 decides which). It has to live there so the session survives reloads. It's deleted on sign-out, on account deletion and on any 401, from either the auth service or the Data API; the player is then cleanly signed out. A Data API 403 only drops the JWT. The adapter keeps nothing longer-lived than that.
- **The risk:** anything in `localStorage` (or a non-`HttpOnly` token) is readable by script on this origin, so **an XSS bug means session theft**. The mitigations:
  - the only third-party script is Google's analytics tag (`gtag.js`), loaded only while usage stats are allowed (see below); with them off, or before an EU/UK player answers, no third-party script runs
  - every player-supplied name is escaped and never inserted as HTML
  - the backend accepts only the narrow RPC functions above, so a stolen session can at worst change or delete that one player's own data
  - a Content-Security-Policy `<meta>` is the next hardening step (PLAN.md Phase 3)

  Also note that `kritisen.github.io` is shared by every repository Pages site of the account. All of them are one origin and share this storage.

### Usage stats (Google Analytics)

The published game can collect usage stats with Google Analytics 4 (GA4), to see which worlds, topics and journeys people play and where they get stuck. No personal data from the game is sent, and accounts are never linked to it. Nothing is collected unless all of these are true:

- a Measurement ID is set in `js/analytics-config.js`. The published site's id (`G-KP2BVV7B7M`, a public identifier) is set there. An empty id turns analytics off completely: no Google script, no requests.
- the page is served over http(s). Opening `index.html` from disk (`file://`) never sends anything.
- your browser sends neither [Global Privacy Control](https://globalprivacycontrol.org/) nor Do Not Track
- you allow it. Outside the EU/UK that's *Settings → Share anonymous usage stats*, which is on by default and saved with your progress. In the EU/EEA, the UK and Switzerland the game asks first (see below). Switching it off stops all further events and sets Google's consent for analytics storage to denied. If it's off when the game loads, the Google script isn't loaded at all.

**What the game sends:** one `page_view` per visit, plus these events. Each has only the params listed, and they are numbers, true/false or short internal ids. The `page_view` carries the page address without its query string or hash, the fixed title "Brickonaut Networking Academy", and an empty referrer, so the site you came from isn't passed on.

| Event | Params |
|---|---|
| `game_start` | none |
| `world_start` | `world_id` |
| `track_jump` | `world_id` (the world the galaxy map's **Start Databricks track** button jumped to) |
| `world_complete` | `world_id`, `stars`, `accuracy_pct` |
| `question_answered` | `world_id`, `question_type` (e.g. `mc`, `numeric`), `topic` (a topic tag such as `dns` or `dbx-pl-aws`), `correct` |
| `journey_open` | `journey_id`, `source` (`library`, `feedback` or `hint`) |
| `journey_complete` | `journey_id`, `first_try` |
| `repair_run_start` | none |
| `ship_disabled` | `world_id` |
| `settings_change` | `setting` (which switch changed, e.g. `music`; not its value) |

**What the game never sends:** names, emails or other personal data, question text, the answers you type or pick, free text of any kind, or your saved progress. `js/analytics.js` drops any param that isn't on the list or isn't a number, a boolean or a short id token.

**What Google adds on its own:** like any GA4 site, Google's script adds standard metadata to each hit: browser and device type, operating system, screen size, language, and an approximate location (city or region). Google works out the location from your IP address. It receives the IP with each request, but [GA4 says it doesn't log or store IP addresses](https://support.google.com/analytics/answer/2763052). While analytics is allowed, GA also sets first-party cookies on this site (`_ga` and `_ga_<id>`) to tell repeat visits apart. These are pseudonymous random identifiers rather than names or contact details; some privacy laws may still treat these identifiers as personal data. Consent Mode keeps `ad_storage`, `ad_user_data` and `ad_personalization` denied at all times, and Google signals and ad personalization are switched off.

If an ad blocker or a network failure stops the Google script, the game carries on, works offline and stops queueing events.

**Note for site owners:** Consent Mode only tells Google what's allowed; the in-game prompt is what collects consent, and only where the time-zone heuristic says EU/EEA/UK/CH. Elsewhere the switch is on by default. If your own situation needs consent from everyone first, default the switch to off.

### EU/EEA, UK and Switzerland: asked first

<img src="screenshots/45-consent-prompt.jpg" alt="Title screen with a small card at the bottom left: Share anonymous usage stats? Helps improve the game. No personal data from the game is sent. Details, No, Yes" width="560"> <img src="screenshots/mobile/11-consent-prompt.jpg" alt="The same card across the bottom of a phone's title screen, below Begin training" width="200">

If your browser's time zone is in the EU/EEA, the UK or Switzerland, a small card at the bottom of the title screen asks *Share anonymous usage stats?* with **Yes**, **No** and **Details** (`privacy.html`). Until you answer, nothing is loaded or sent: no Google script, no cookies, no events, not even the page view. **Yes** tells Google analytics storage is granted and then sends the one page view; **No** sends nothing. Your answer is saved with your progress (and in exported saves), so you're asked once. *Settings → Share anonymous usage stats* shows the same answer and changes it at any time. Saves from before the prompt that had the switch turned off count as a No.

The card is not a blocking pop-up. It shows on the title screen, and on wider screens also on the galaxy map; it never shows during a mission, over a dialog, or (on phones) over the map's mission card. It's never shown when analytics is off anyway (no id, `file://`, Global Privacy Control or Do Not Track).

**How the game decides to ask:** from the time zone your browser reports (`Intl.DateTimeFormat().resolvedOptions().timeZone`), with no network lookup. Every `Europe/*` zone asks, except zones only used outside the EU/EEA/UK/CH (Russia, Belarus, Turkey, Ukraine and Moldova). So do the EU/EEA zones outside `Europe/*`, including Iceland, the Canary Islands, Ceuta and Melilla (`Africa/Ceuta`), Madeira, the Azores, the Faroe Islands, Svalbard and Jan Mayen, Cyprus (`Asia/Nicosia`, `Asia/Famagusta`), France's overseas regions (Réunion, Mayotte, Guadeloupe, Martinique, French Guiana, Saint-Martin) and the legacy `CET`/`MET`/`WET`/`EET` zones; the full list is in `js/analytics.js`. Western Balkan zones (e.g. `Europe/Belgrade`) also ask, because some EU countries' zones are aliases of them; it errs on the side of asking. This is a heuristic: a VPN or a laptop set to another time zone can be wrong either way.

**Google's region default:** separately, the game sets a Consent Mode default for the EEA, the UK and Switzerland (by country code: `analytics_storage`, `ad_storage`, `ad_user_data` and `ad_personalization` all denied, `wait_for_update: 500`) before the global default. Google applies it from its own lookup of your IP address, so both layers apply: a visitor whose IP is in that region but whose time zone isn't (and so isn't asked) gets analytics storage denied, which means no analytics cookies. If you said Yes in the game, that wins.

Everyone else gets the switch on by default, as before.

### Measurement ID and forks

`js/analytics-config.js` holds `var GA_MEASUREMENT_ID = 'G-KP2BVV7B7M';`, the GA4 web stream for the published site. **If you fork or re-host the game**, replace it with your own stream's id or blank it (`''`). Otherwise your copy reports into this property.

### Setting up a GA4 property (site owner)

These are the steps used for the published site. A fork needs its own property:

1. In [Google Analytics](https://analytics.google.com/), create a GA4 property under *Admin → Create → Property*, then add a **Web** data stream for `https://kritisen.github.io/brickonaut-networking-academy/`.
2. On the stream, switch **Enhanced measurement** off (the master toggle). Otherwise GA adds events the game doesn't list: scrolls, outbound clicks, site search, video engagement, file downloads, form interactions, and its own page views on history changes. If you'd rather keep the master toggle on, open its settings and turn off every item in it.
3. Copy the stream's **Measurement ID** (`G-XXXXXXXXXX`) and paste it into `js/analytics-config.js`:
   ```js
   var GA_MEASUREMENT_ID = 'G-XXXXXXXXXX';
   ```
4. Commit and push to `main`. GitHub Pages republishes, and events show up under *Reports → Realtime* within a minute or so. Custom params such as `world_id` and `topic` appear in standard reports once you register them under *Admin → Custom definitions*.

Malformed ids (anything that isn't `G-` plus uppercase letters and digits) are ignored. The tests never send anything to Google, even with the real id committed:
- the unit tests set their own id in a sandbox
- the headless test plays over `file://` (analytics off) and serves an empty config for its main `http://` pass
- one probe serves the real config over `http://` to prove gtag would be requested exactly once, with exactly one `page_view` queued. That request is blocked inside the browser.
- Google hosts are blocked throughout

## Disclaimer

This is an unofficial, personal learning project. It is not affiliated with, sponsored by, or endorsed by Databricks, Microsoft, Amazon Web Services, or Google. Product names are trademarks of their respective owners.

Databricks and the Databricks logo are trademarks of Databricks, Inc.

The facts in the question bank are paraphrased from public documentation, and every Databricks question links to the page it was checked against, for example:

- [Databricks networking overview](https://docs.databricks.com/aws/en/security/network/)
- [Serverless compute plane networking](https://docs.databricks.com/aws/en/security/network/serverless-network-security/)
- [Azure Databricks Private Link concepts](https://learn.microsoft.com/en-us/azure/databricks/security/network/concepts/privatelink-concepts)
- [Private Service Connect on Databricks on Google Cloud](https://docs.databricks.com/gcp/en/security/network/classic/private-service-connect)

Cloud products change often, so details can go out of date. Always verify against the current documentation before you rely on anything here.

## License

[MIT](LICENSE) © 2026 Kriti Sen Sharma
