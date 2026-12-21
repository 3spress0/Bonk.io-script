# Harvest notes — Bonk.io community research

Technique/protocol research behind `bonk-menu.user.js`. No third-party script is
copied verbatim into the new menu sections; ideas, protocol facts, and verified
source anchors are reimplemented fresh. Review each source's license before any
redistribution.

## GreasyFork sources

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

- **XP exploit scripts** ("XP Invoker", "Football Goal XP"): server-side reward
  manipulation; out of scope.
- **Lagbot / ping spoofer**: already covered by the opt-in ping-delay experiment;
  a display-only spoof would require unverified packet rewriting.
- **CopySkin** (`/copyskin`): skin data format understood via kklee, but the
  apply path is unverified — left for a future session.
- **Grappling-hook / VTOL / Pool game modes**: large source patches that only
  fit older builds; too fragile for the phased patcher right now.
