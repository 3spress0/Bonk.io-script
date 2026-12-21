# Bonk.io-script

> [!WARNING]
> Made largely using AI as a side gig.

Experimental userscript that adds diagnostics, display controls, gameplay experiments, and room utilities to Bonk.io. It is not an official Bonk.io client and depends on undocumented/minified game internals; updates to the game can disable features or prevent the menu from loading.

Current menu areas: teleport/checkpoints, gameplay assists (heavy/grapple/bow bots with optional self-improving aim learning, anti-AFK, trajectory overlay), a physics playground (freeze, knockback burst, catapult, scatter, and a live gravity engine hook with moon/zero-g/heavy/reverse presets), custom game modes (space ball, moon hop, sumo, gravity chaos, boost), chat tools (quick chat wheel, macros, notes, an AI chat assistant, live chat translator), display/visuals (ESP overlays, HUD, zoom, name-style effects, account switcher, music player), network experiments, an XP farmer, diagnostics, and room tools (watchers, filters, typing display, auto rejoin, host lobby controls with a rounds override, room automation).

## Install and update

1. Install a userscript manager such as Tampermonkey or Violentmonkey.
2. Create a new userscript and paste the contents of [`bonk-menu.user.js`](bonk-menu.user.js), or use the manager's local-file import.
3. Save, reload `https://bonk.io/`, and open a room to test. Review the script before granting it access to Bonk.io.
4. To update a manual installation, replace the script contents with the reviewed version from this repository. The embedded userscript metadata does not provide a maintained update endpoint for this project.

Use experimental gameplay and room actions only in private rooms where all participants consent. Host actions (including start, kick, and ban) should only be used by the room host. Network experiments may disrupt connections; IP capture can expose sensitive network addresses. The script's local settings, notes, and histories are stored in the Bonk.io frame's `localStorage`; they are not intentionally uploaded by this project. Avoid sharing exported settings or diagnostic traces without checking them first.

Data-leave notices for the optional services: the AI assistant sends your chat text and API key to the configured API provider, the live translator sends message text to Google Translate, and the XP farmer replays the game's own XP-request packet (the server decides what it grants and may rate-limit repeats). The account switcher stores captured logins AES-encrypted behind a master passphrase in this browser only; exports stay encrypted.

## Known limitations

- Game source injection depends on internal source anchors. Check the Diagnostics tab after a game update; a missing anchor can disable a feature. The gravity hook is an optional patch phase: when its anchor is missing, gravity changes only apply at the next round start (if at all) — the patch report shows what matched.
- Some features require host status, a live round, a compatible browser, or a particular game mode. Physics-playground actions and teleport restart the round for everyone in the room.
- Name-style effects (rainbow name, name color) send experimental style packets and are only visible on game builds that honor them.
- This repository bundles code attributed in its source to the Bonk.io AI Control (Trajectory Bot). Additional techniques and protocol facts were researched from public Bonk.io community scripts (Bonk Toolkit, bonk.io quick chats, Bonk Cheat Client, Bonk.io Aimbot, Rainbow Name, bonkRL, BonkLIB, Code Injector, pybonk and others) — each harvest site in `bonk-menu.user.js` lists its source; v3.3–v3.4 logic is written fresh, while the v3.5 batch (AI assistant, typing display, account switcher, auto rejoin, XP farmer, translator, music player) adapts actual source flows harvested from ChatGPT Integration (470447, MIT), Chat Typing Indicator (586025), Account Switcher (543342), Automatic Re-Join (456707, GPL-3.0), XP Invoker (584874) and Music & Live Chat Translator (569820) — see `HARVEST.md` for the exact mapping and licenses. Review the bundled sections and their notices before redistributing.
- The script modifies page-level browser APIs to observe game traffic and patch the game's loader. Conflicts with other userscripts are possible.

## Troubleshooting

- **Menu missing:** confirm the userscript is enabled on `bonk.io`, reload the game, and inspect the browser console for script errors.
- **Feature unavailable:** check Diagnostics for patch/anchor status and confirm the room state and permissions required by the feature.
- **After game updates:** turn experimental features off, test in a private room, and report the affected feature and diagnostic status. Do not share raw network payloads, addresses, or account credentials.

## Development and checks

With Node.js 20 or newer, install the development dependency and run:

```sh
npm ci
npm test
```

The tests check JavaScript syntax, verify the top-frame guard, and execute the userscript inside a jsdom iframe. The runtime smoke test confirms the menu mounts, expected tabs appear, moderation helpers reject non-host/self/invalid targets, and a kick does not silently become a ban. jsdom is not a real browser or Bonk.io server: game-source patch anchors, rendering, network exchanges, and live gameplay still require manual checks in a browser and private test room.

## License

The repository's licensing and attribution should be read together with the notices embedded in `bonk-menu.user.js`, including the bundled bot's separate attribution/license text. Do not assume every bundled section has identical provenance; resolve and document licensing before redistribution.
