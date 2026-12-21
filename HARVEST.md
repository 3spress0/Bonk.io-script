# Harvest notes — Bonk.io community research

Technique/protocol research behind `bonk-menu.user.js`. No third-party script is
copied verbatim into the new menu sections; ideas, protocol facts, and verified
source anchors are reimplemented fresh. Review each source's license before any
redistribution.

## GreasyFork sources

### v3.5 pass — named-script integrations (source flows harvested)

| Script (ID) | Author | License | What we took |
| --- | --- | --- | --- |
| ChatGPT Integration (470447) | rats410 | MIT | `POST api.openai.com/v1/chat/completions` request shape (model / max_tokens / temperature 1 / freq 0.2 / pres −1 / stop `#;`), trigger-word chat interception, `choices[0].message.content` reply path, `/key /cmds /setup` command style, chat DOM ids. Landed as the AI assistant (key / model / endpoint / trigger configurable) |
| Chat Typing Indicator (586025) | bonkverse | none listed | Typing protocol: out `42[24]` throttled 2 s; in `42[30,{id}]`; names from `42[3]` roster / `42[4]` join / `42[5]` leave; lobby avatar speech-bubble + in-game pinned "X is typing…" line, 3 s auto-clear; double-Enter chat nudge (both inputs emptied first). Landed as Typing display (Rooms tab) |
| Account Switcher (543342) | kitaesq | none listed | XHR `send` tap on `login_legacy.php` / `account_changepassword.php` success → capture {username,password}; one-click re-login via `loginwindow_username` / `loginwindow_password` / `loginwindow_submitbutton`; export/import. Landed as the Account switcher (Display tab) with an **upgrade: AES-GCM vault behind a master passphrase** (the original stores plaintext) |
| Automatic Re-Join (456707) | rrreddd | GPL-3.0 | Observer on `#sm_connectingWindow_text` for `room_full` / `no_entry_client` → cancel (`#sm_connectingWindowCancelButton`) → `#roomlistjoinbutton` → refill `#roomlistjoinpasswordtext` → `#roomlistpassjoinbutton`. Landed as Auto rejoin (Rooms tab) + a 5-attempt cap (original retries forever) |
| XP Invoker (584874) | MrBonkeiro & GreninjaOP | none listed | The XP request packet: `42[38]` (= network `sendReqXP`, pybonk id 38) replayed on an interval. Landed as the XP farmer (Rooms tab): toggle + interval + request counter, `/xp on\|off` |
| Football Goal XP (607758) | Ansonii-Crypto | MIT | Verification that native XP awards go through `net.sendReqXP()` and run only for logged-in players (guest check) — informs the XP farmer's docs |
| Music & Live Chat Translator (569820) | Ycreamster | none listed (monolith with GM grants) | Translator record shape `{original, translated, detected}`; target-language picker; `translate.googleapis.com/translate_a/single?client=gtx&tl=…&dt=t&q=…` endpoint; YouTube mini-player concept. Landed as Live translator (Chat tab) + floating music player (Display tab), plain JS, no GM grants |

Custom game modes ("big custom gamemode" ask): preset mode pack (space ball / moon hop /
sumo / gravity chaos / boost) composed from the verified gravity hook + host physics
actions — a compact take on the gmmaker (Game Mode Maker) idea; see
BonkModdingCommunity/kklee + gmmaker for the full engine. Ours: `setGameMode()` presets +
`/mode <name>` command.

**Privacy notices (shown in the UI):** the AI assistant sends chat text + your API key to
the API provider; the live translator sends message text to Google Translate; the XP
farmer replays the game's own XP request and the server decides what it grants (it can
rate-limit or ignore repeats). The account vault never leaves the browser (encrypted
export only). Not integrated from 569820: its encrypted P2P Bonkverse private chat, music
sync across players, player profiles, report/mute system, photo albums, PeerJS stub.

### v3.4 pass

| Script | Author | License | What we took |
| --- | --- | --- | --- |
| Bonk Toolkit (587995) | Meleko | MIT | State-snapshot transform concept: physics playground (freeze / burst / catapult / scatter) committed through the host restart path |
| bonk.io quick chats (595135) | zeloo | MIT | Hold-key radial quick-chat wheel concept (our Insert wheel + 8 editable slots) |
| Bonk.io Rainbow Name (585320) | Greninja9257 | "don't copy" | Protocol shape only: style updates travel as `42[4,{"type":"style","from":name,"style":[r,g,b]}]`; no code copied. Implemented as rainbow name + fixed name color (experimental) |
| Bonk.io Aimbot (594206) | ethyr | none shown | Self-improving aim concept: per-shot scoring corrects systematic solver error. Implemented as per-distance-bucket bow-aim bias learned from observed misses/hits |
| Bonk Cheat Client (582563) | Steairy | MIT | HeavyBot motion-history collision predictor + AutoGrapple retract-on-contact (harvested earlier); contact-tap pulse mode added in v3.4 |
| Greg's touch-tap script (610081) | Greg | none shown | Contact-tap concept: tap Space when balls touch (edge-triggered pulse in the heavy bot) |
| Remove Round Limit (573807) | 333xcv333 | none shown | Rounds-clamp bypass concept. We do NOT use its fragile source regex: our host lobby control sends the rounds packet (1–999) directly (vocabulary via pybonk) |
| Bonk Host (435169) | Salama_ | none shown | Host-room behaviour reference for the automation/lobby controls (reimplemented) |
| bonkRL (594202) | pixel melt | MIT | Proxy capture of PhysicsClass/inputHandler/networkEngine, alpha2s loader takeover (harvested earlier) |
| BonkLIB (508104) | FeiFei et al | MIT | Step-event anchor `return z0M[720];` (harvested earlier) |
| Code Injector (433861) | Excigma | GPL-3.0 | appendChild/alpha2s interception concept (harvested earlier) |
| Football+ (458455) | pixel melt | MIT | Football physics tuning anchors (`=32.0;if` etc.) — verified only `=32.0;if` survives in the 2024 build; not wired in yet |
| Bonk.io Arrow Trajectory (558172) | TritonZ | none shown | Bounce-exact arrow preview reference (harvested earlier; fresh implementation) |

## GitHub sources

| Repo | What we took |
| --- | --- |
| kookywarrior/all-bonkio-scripts | The `2024-04-10.js` alpha2s snapshot was used to **verify** the gravity patch anchors (see below). Reference copy kept locally in `.ref/` (gitignored) |
| BonkModdingCommunity/kklee | Map/skin data format reference (future: copy-skin) |
| Bluemax666/Bonk | Trajectory-bot inspiration for the bundled AI Control (already credited there) |
| x64bitMango/Bonk.io-XSS-Exploit | Read for awareness only (WebRTC ICE poisoning). No exploit code is implemented here |

## Verified source anchors (2024-04-10 alpha2s snapshot)

- World gravity creation: `new X[n](new Y[m](0,20))` — exactly 1 match; patched
  to read `window.__stGravityY`.
- Round-start gravity re-pin: `if(...GetGravity().y != 20){ ...SetGravity(new Y[m](0,20)); }`
  — exactly 1 match; patched to the runtime value **and** a closure
  `window.__stGravity.set(y)` is spliced in right after it, capturing the
  obfuscated world/slot/ctor identifiers so runtime gravity changes call the
  engine's own setter (method names live in the string table, so this closure
  is the only reliable way to invoke it).
- BonkLIB step anchor `return z0M[720];` — 1 match (v3.2+ step hooks).
- Football acceleration `=32.0;if` — 1 match (inside `applyInputs`).
  `.linearDamping=2.4;` / `.Multiply(0.7);` — absent in this build.

## Not implemented (and why)

- **XP exploits** — now IMPLEMENTED (v3.5) as the XP farmer: the community
  scripts turned out to replay the game's own `42[38]` XP request rather than
  forge rewards, which is client-side and safe to integrate. The server still
  decides what it grants.
- **Lagbot / ping spoofer**: already covered by the opt-in ping-delay experiment;
  a display-only spoof would require unverified packet rewriting.
- **CopySkin** (`/copyskin`): skin data format understood via kklee, but the
  apply path is unverified — left for a future session.
- **Grappling-hook / VTOL / Pool game modes**: large source patches that only
  fit older builds; too fragile for the phased patcher right now. The custom
  game-modes pack covers gravity-based modes instead.
- **Bonkverse platform pieces from 569820** (P2P private chat, synced music,
  profiles, reports): out of scope — this project is one menu, not a platform.
