// ==UserScript==
// @name         Bonk Host Test-Mode Teleport (experimental)
// @namespace    local.bonk.solo.teleport
// @version     3.5.0
// @description  Experimental Bonk menu for private rooms with consenting players.
// AI-assisted menu modifications; the bundled bot is credited below.
// @match        https://bonk.io/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
//
// v3.5 changes (harvest batch 2 — real source flows integrated from GreasyFork):
//  - AI chat assistant (from ChatGPT Integration 470447, MIT): messages with a
//    trigger word go to an OpenAI-compatible chat API instead of chat; the
//    reply is posted as "AI: …". Configurable key / model / endpoint.
//  - Typing display (from Chat Typing Indicator 586025): speech-bubble badge on
//    the lobby avatar and a "X is typing…" line in the in-game chat log,
//    auto-clearing after 3 s, with the double-Enter chat nudge.
//  - Account switcher (from Account Switcher 543342): captures your own
//    logins via the login_legacy.php XHR tap and re-logs with one click —
//    but the vault is AES-GCM encrypted behind a master passphrase instead of
//    plaintext, and export stays encrypted.
//  - Auto rejoin (from Automatic Re-Join 456707, GPL-3.0): watches the
//    connecting window for "room full" / "no entry" and re-joins with the
//    saved password, up to 5 attempts.
//  - Live chat translator (from Music & Live Chat Translator 569820): incoming
//    lines get a translated line underneath via Google Translate (gtx endpoint).
//  - Music player (from the same script): floating YouTube mini-player with
//    volume control and drag.
//  - Fix: menu chat commands were being broadcast to the room instead of run
//    locally (intercept regex matched only /tp /zoom /off).
//
// v3.4 changes (hack harvest — re-scoured GreasyFork and GitHub; ideas and
// protocol facts collected, all logic written fresh):
//  - Gravity control with a verified engine hook: optional source-patch phase
//    (anchors checked against a 2024 alpha2s snapshot) captures the physics
//    world's gravity setter, so moon / zero-g / heavy / reverse gravity apply
//    immediately at runtime instead of waiting for a round restart.
//  - Physics playground (host): freeze-all, knockback burst, catapult and
//    scatter commit through the proven restart-snapshot path (same mechanism
//    as teleport), so the whole room sees the effect.
//  - Contact-tap heavy mode: taps Space briefly on imminent contact instead of
//    holding it (concept from Greg's touch-trigger script + Bonk Cheat Client).
//  - Bow aimbot learns: per-distance aim bias self-corrects from observed
//    misses and hits, persisted in localStorage (concept from ethyr's
//    predictive self-improving Bonk.io Aimbot).
//  - Quick chat wheel: hold Insert for a radial wheel of 8 editable quick
//    messages (concept from zeloo's bonk.io quick chats).
//  - Name style: rainbow name and fixed name color via style packets
//    (protocol shape observed in Greninja9257's Rainbow Name; experimental —
//    visible only on game builds that honor style messages).
//  - Host lobby controls: rounds override (sends the rounds packet directly,
//    bypassing the 1–9 lobby input clamp), team lock, teams toggle, room
//    rename (protocol vocabulary via pybonk; behaviour follows Bonk Host).
//  - Menu chat commands extended: /rainbow /color /gravity /freeze /burst
//    /wheel /learn.
//  - Patch report now includes the gravity-hook anchor results.
//
// v3.3 changes (feature pack — ideas adapted from Bonker Client, Bonk Cheat
// Client and other public bonk.io userscripts; all logic written fresh):
//  - New Visuals tab: ESP lines, player rings, name tags, hitbox ring,
//    velocity vectors, death line, arrow-flight preview, FPS counter,
//    HUD, screenshot, camera zoom, screen dimmer, per-player hide.
//  - New Rooms tab: room watcher with alert, one-click rejoin, auto-vote,
//    hide full/GMM rooms, modded-on-top sort, chat timestamps, keyword
//    highlight, anti-spam collapse, mute list, clear chat, map history,
//    session stats, settings export/import.
//  - Auto-heavy upgraded to collision prediction (inertial + acceleration
//    lookahead from motion history) with proximity fallback mode.
//  - Auto-grapple retracts the moment a hit becomes likely (same predictor).
//  - Bow aimbot gains lead prediction (gravity + target velocity) and an
//    optional auto-release when the aim settles on target.
//  - Anti-AFK v2: randomized key, interval and micro mouse jiggle.
//  - Trajectory overlay now simulates gravity with bouncing, not a line.
//  - Chat quick-macro bar (6 slots, F1–F6), input history (Up/Down).
//  - Typing indicator packets (24 out / 30 in) wired to the activity feed.
//  - Session/map history persisted in localStorage.
//
// v3.2 changes:
//  - Phased game-source patching: the step hook is required; the restart
//    (teleport) hook and free-join hook are optional, so one missing anchor
//    no longer disables the whole menu.
//  - Patched source is syntax-checked before it is installed. If our patch
//    would break the game, the stock game is loaded instead (fail open).
//  - All source edits are index-based splices (no String.replace patterns),
//    so identifiers containing "$" can never corrupt the replacement.
//  - Patch report in Diagnostics: anchor offsets, phase results, syntax check.
//  - Restart watchdog now uses a generation token (a queued teleport can no
//    longer be cancelled by an earlier watchdog).
//  - Tracer no longer JSON-parses every network packet while it is off.
//  - Delayed pings are flushed when the socket closes (no timer leaks).
//  - Step-heartbeat shown in the status line; tab bar is keyboard accessible.
//
(() => {
  'use strict';
  // The main page embeds the game; avoid installing a duplicate menu on the parent.
  if (window.top === window.self) return;
  // Tampermonkey can inject a script twice; a second menu would double-wrap
  // WebSocket and stack duplicate panels.
  if (window.__soloTeleport) return;
  const mod = window.__soloTeleport = {
    bots: {heavy:false, grapple:false, gHeld:false, heavyHeld:false, grappleHeld:false, manualHeavy:false}, state: null, pending: null, samples: [], mode: '', checkpoints: {}, status: 'Waiting for game…', patched: false, myId: null, hostId: null, callbacks: {}, savedState: null, restartReady: false,
    traceOn: false, steps: 0, lastStepAt: 0, restartToken: 0,
    stateTransforms: [],
    patchReport: {phases: [], anchors: [], syntax: 'unchecked', reverted: false}
  };
  mod.freeJoin = { enabled:false, core:null, roster:[], hook:false };
  // console rotzooi, handy when bonk decides to break again
  try { mod.debug = localStorage.getItem('stDebug') === '1'; } catch (e) { mod.debug = false; } // default off; toggled + persisted by #st-debug-console
  mod.log = function(event,details) {
      if (!mod.debug) return;
      if (details === undefined) console.debug("[Bonk menu]",event);
      else console.debug("[Bonk menu]",event,details);
  };
  mod.log("script loaded");
  // Explicitly opt-in and memory-only network experiments.
  mod.network = {pingDelay:0, pending:new Set(), ipEnabled:false, addresses:new Set(), refresh:null};
  const icePrototype = window.RTCPeerConnection && window.RTCPeerConnection.prototype;
  if (icePrototype && typeof icePrototype.addIceCandidate === 'function') {
    const originalIce=icePrototype.addIceCandidate;
    icePrototype.addIceCandidate=function(candidate, ...rest) {
      if (mod.network.ipEnabled && candidate) {
        const pieces=typeof candidate.candidate==='string'?candidate.candidate.split(/\s+/):[];
        const address=typeof candidate.address==='string'&&candidate.address ? candidate.address : pieces[4];
        if (typeof address==='string' && /^[0-9a-f:.]+$/i.test(address) && address.length<=45) {
          mod.network.addresses.add(address); if(mod.network.refresh) mod.network.refresh();
        }
      }
      return originalIce.call(this,candidate,...rest);
    };
  }
  // Summarize only documented game-start packets; no payload, tokens, URLs, or raw messages.
  // Gated on mod.traceOn BEFORE parsing: start packets carry whole maps and
  // states, and JSON-parsing every packet while the tracer is off is wasted work.
  function traceStartPacket(data, direction) {
    if (typeof data !== 'string' || !data.startsWith('42[') || !mod.traceOn) return;
    try {
      const p = JSON.parse(data.slice(2));
      if (!Array.isArray(p) || !((direction === 'out' && p[0] === 5) || (direction === 'in' && p[0] === 15))) return;
      const body = direction === 'out' ? p[1] : p[3];
      const encoded = direction === 'out' ? body && body.is : p[2];
      const settings = direction === 'out' && body ? body.gs : body;
      const details = ['event=' + p[0], 'fields=' + p.length, 'state=' + (typeof encoded === 'string' ? 'string(length ' + encoded.length + ')' : typeof encoded), 'settings=' + (settings && typeof settings === 'object' ? 'object' : typeof settings)];
      for (const key of ['isTest','testMode','hideMapCredit','noMapCredit','isEditorTest']) {
        if (settings && typeof settings[key] === 'boolean') details.push(key + '=' + settings[key]);
        if (body && typeof body[key] === 'boolean' && body !== settings) details.push('body.' + key + '=' + body[key]);
      }
      mod.trace('start packet ' + direction + ' ' + details.join(' '));
    } catch (_) {}
  }
  // Observe room events to identify our player slot. Never log or transmit traffic.
  // The host's create-room request uses slot 0; a join response supplies the ID.
  const originalSend = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    if (String(this.url).includes('socket.io/')) {
      traceStartPacket(data, 'out');
      if (mod.network.pingDelay > 0 && typeof data==='string' && data.startsWith('42[')) {
        try { const p=JSON.parse(data.slice(2));
          if (p[0]===1 && p[1] && typeof p[1]==='object' && Number.isInteger(p[1].id)) {
            const ws=this, entry={ws,data,timer:null};
            entry.timer=setTimeout(()=>{mod.network.pending.delete(entry);if(ws.readyState===1) originalSend.call(ws,data);},mod.network.pingDelay);
            mod.network.pending.add(entry); return;
          }
        } catch (_) {}
      }
      if (!this.__soloTpObserved) {
        this.__soloTpObserved = true;
        this.addEventListener('message', event => {
          traceStartPacket(event.data, 'in');
          if (typeof event.data !== 'string' || !event.data.startsWith('42[')) return;
          try {
            const packet = JSON.parse(event.data.slice(2));
            if (mod.freeJoin.onPacket) mod.freeJoin.onPacket(packet,this);
            if (mod.roomEvent && [24,29,30,40].includes(packet[0])) { mod.log("room event",packet[0]); mod.roomEvent(packet[0], packet); }
            if (packet[0] === 3 && Number.isInteger(packet[1]) && packet[1] >= 0) { mod.currentSocket = this; mod.checkpoints = {}; mod.log("room joined",{player:packet[1],host:packet[2]}); mod.myId = packet[1]; mod.hostId = Number.isInteger(packet[2]) ? packet[2] : null; mod.state = null; mod.samples = []; }
          if (packet[0] === 41) { const id = packet[1] && packet[1].newHost; mod.hostId = Number.isInteger(id) && id >= 0 ? id : null; mod.pending = null; }
            if (packet[0] === 6) { const id = packet[2]; mod.hostId = Number.isInteger(id) && id >= 0 ? id : null; mod.pending = null; }
          } catch (_) {}
        });
        this.addEventListener('close', () => {
          // Drop pings queued for this socket so delayed responses are never
          // sent on a dead connection and timers do not outlive the room.
          for (const entry of [...mod.network.pending]) {
            if (entry.ws === this) { clearTimeout(entry.timer); mod.network.pending.delete(entry); }
          }
          if (mod.currentSocket !== this) return;
          mod.currentSocket = null; mod.freeJoin.enabled = false; mod.freeJoin.roster = []; if (mod.freeJoin.refresh) mod.freeJoin.refresh(); mod.network.addresses.clear(); if(mod.network.refresh) mod.network.refresh(); mod.checkpoints = {}; mod.myId = null; mod.hostId = null; mod.state = null; mod.pending = null; mod.samples = []; if(mod.releaseBots) mod.releaseBots();
        });
      }
      if (typeof data === 'string' && data.startsWith('42[12,')) { mod.currentSocket = this; mod.freeJoin.enabled = false; mod.freeJoin.roster = [{team:1}]; if (mod.freeJoin.refresh) mod.freeJoin.refresh(); mod.checkpoints = {}; mod.log("room creation requested"); mod.myId = 0; mod.hostId = 0; mod.state = null; mod.samples = []; }
    }
    return originalSend.apply(this, arguments);
  };
  // Deep-clone helper for the physics state. structuredClone is preferred;
  // the JSON fallback keeps older browsers working.
  function cloneState(value) {
    if (typeof structuredClone === 'function') { try { return structuredClone(value); } catch (_) {} }
    return JSON.parse(JSON.stringify(value));
  }
  // Slot mapping is based on the documented room protocol; fail closed if unknown.
  mod.onStep = function (s, stepArgs) {
    mod.steps++; mod.lastStepAt = performance.now();
    mod.lastState = s;
    // one-time census of the step call's arguments: gameSettings (mode/map/
    // physics) rides along here when the injector anchor sits inside the real
    // step function — captured for the bot's game-mode detection.
    if (stepArgs && !mod._argsDumped) {
      mod._argsDumped = true;
      try {
        const parts = [];
        for (let i = 0; i < stepArgs.length; i++) {
          const a = stepArgs[i];
          parts.push(i + ':' + (a && typeof a === 'object'
            ? (Array.isArray(a) ? 'array(' + a.length + ')'
              : 'obj{' + String(Object.keys(a).slice(0, 10)).slice(0, 140) + '}')
            : typeof a));
          if (a && typeof a === 'object' && !Array.isArray(a) && !a.discs &&
              ('map' in a || 'gameMode' in a || 'gravity' in a || 'scale' in a || 'physics' in a)) mod.gameSettings = a;
        }
        mod.log('step args(' + stepArgs.length + '): ' + parts.join(' | '));
      } catch (e) {}
    }
    if (!s || !Array.isArray(s.discs)) return;
    const d = Number.isInteger(mod.myId) ? s.discs[mod.myId] : null;
    const discValid = !!(d && Number.isFinite(d.x) && Number.isFinite(d.y));
    if (discValid !== mod.lastDiscState) { mod.lastDiscState = discValid; mod.log("player disc available",discValid); }
    if (mod.runBots) mod.runBots(s, d);
    if (mod.runBow) mod.runBow(s, d);
    if (mod.captureTrajectory) mod.captureTrajectory(s, d);
    const valid = d && Number.isFinite(d.x) && Number.isFinite(d.y);
    mod.state = valid ? { x:d.x, y:d.y, xv:d.xv, yv:d.yv, da:d.da, team:d.team, at:performance.now(), id:mod.myId } : null;
    if (mod.pending) {
      if (valid && mod.pending.id === mod.myId && mod.myId === mod.hostId && mod.restartReady) {
        try {
          const copy = cloneState(s), target = copy.discs[mod.myId];
          target.x = mod.pending.x; target.y = mod.pending.y; target.xv = Number.isFinite(mod.pending.vx) ? mod.pending.vx : 0; target.yv = Number.isFinite(mod.pending.vy) ? mod.pending.vy : 0;
          hostRestartSnapshot(copy, 'teleport');
        } catch (e) { mod.status = 'Could not copy state: ' + e.message; }
      } else mod.status = 'Cancelled: host identity, disc or restart hook unavailable.';
      mod.pending = null; update();
    }
    // Physics playground: queued state transforms commit through the same
    // host-restart path as teleport (freeze / burst / catapult / scatter).
    if (mod.stateTransforms.length && valid && mod.hostId !== null && mod.myId === mod.hostId && mod.restartReady) {
      const fns = mod.stateTransforms.splice(0);
      try {
        const copy = cloneState(s);
        for (const fn of fns) { try { fn(copy); } catch (e) { mod.log('state transform', e); } }
        hostRestartSnapshot(copy, 'physics');
      } catch (e) { mod.status = 'Could not transform state: ' + e.message; }
      update();
    }
  };
  // Host restart from a modified state snapshot. Teleport and the physics
  // playground both commit through here; the restart hook must be installed.
  function hostRestartSnapshot(copy, label) {
    mod.savedState = copy;
    const token = ++mod.restartToken;
    mod.log(label + ' snapshot prepared', { host: mod.myId === mod.hostId });
    if (mod.trace) mod.trace(label + ' snapshot prepared; host=' + (mod.myId === mod.hostId) + ' discCount=' + copy.discs.filter(Boolean).length);
    mod.status = 'Restarting round from modified state; verify with friends.';
    setTimeout(() => {
      if (!mod.savedState) return;
      try {
        const editor = document.getElementById('newbonklobby_editorbutton');
        const panel = document.getElementById('mapeditorcontainer');
        const test = document.getElementById('mapeditor_midbox_testbutton');
        if (!editor || !panel || !test) throw new Error('Editor test button not found');
        if (getComputedStyle(panel).display === 'none') editor.click();
        if (mod.trace) mod.trace('immediate editor test click; panel display=' + getComputedStyle(panel).display);
        test.click();
        mod.status = 'Immediate test requested; check ' + label + ' and banner on both screens.'; update();
      } catch (e) { mod.savedState = null; mod.status = 'Restart error: ' + e.message; update(); }
      setTimeout(() => {
        // Only the watchdog that belongs to THIS snapshot may clear it;
        // a newer queued teleport keeps its own token and deadline.
        if (mod.savedState && mod.restartToken === token) { mod.savedState = null; mod.status = 'Restart not confirmed; no state applied.'; update(); }
      }, 10000);
    }, 0);
  }
  // Late-loaded features (session stats, arrow preview) register here instead
  // of re-wrapping mod.onStep — patch() can fire during mount(), before those
  // features exist, and would otherwise miss the first steps/round.
  mod.onStepHooks = [];
  const _baseOnStep = mod.onStep;
  mod.onStep = (s, a) => { _baseOnStep(s, a); for (const fn of mod.onStepHooks) { try { fn(s); } catch (e) { mod.log('onStep hook', e); } } };
  // Patch the game source in phases:
  //   1. step hook (required — everything reads the physics state from it)
  //   2. restart injection (optional — teleport/checkpoints/launch)
  //   3. free-join hook (optional — auto-admit players)
  //   4. syntax check (fail open: an invalid patch never breaks the game)
  // All edits are index-based splices; no String.replace special patterns.
  function patch(src) {
    if (src.includes('window.__soloTeleport.onStep(arguments[0]')) {
      mod.patched = true;
      mod.patchReport = {phases:['already patched (re-run)'], anchors:[], syntax:'ok', reverted:false};
      return src;
    }
    const report = mod.patchReport = {phases:[], anchors:[], syntax:'unchecked', reverted:false};
    const note = msg => { report.phases.push(msg); mod.log('patch', msg); };

    // ---- Phase 1: step anchor (required) ----
    // Primary pattern matches this build: z[z0M[2][131]]={discs…
    // Relaxed pattern tolerates wider variable names / one fewer index level.
    const anchorPatterns = [
      { name:'onStep-primary', source:'[A-Z]\\[[A-Za-z0-9\\$_]{3}(\\[[0-9]{1,3}\\]){2}\\]=\\{discs' },
      { name:'onStep-relaxed', source:'[A-Za-z0-9_$]{1,12}\\[[A-Za-z0-9_$]{1,12}\\[[0-9]{1,4}\\](\\[[0-9]{1,4}\\])?\\]=\\{discs' }
    ];
    let anchor = null;
    for (const p of anchorPatterns) {
      const all = [...src.matchAll(new RegExp(p.source, 'gi'))];
      report.anchors.push(p.name + ': ' + all.length + ' match(es)');
      if (all.length === 1) { anchor = { text: all[0][0], index: all[0].index, name: p.name }; break; }
    }
    if (!anchor) { mod.status = 'Patch failed: game version not recognized (step anchor).'; update(); return null; }
    // The injected call reads arguments[0], so the anchor must sit inside an
    // obfuscated function (those always start with var X=[arguments]).
    const scopeWindow = src.slice(Math.max(0, anchor.index - 4000), anchor.index);
    if (!/=\s*\[arguments\]/.test(scopeWindow)) {
      report.anchors.push('scope check: no [arguments] wrapper near anchor');
      mod.status = 'Patch failed: step anchor is not inside a function scope.';
      update(); return null;
    }
    note('step hook injected before anchor @' + anchor.index + ' (' + anchor.name + ')');
    let out = src.slice(0, anchor.index) + 'window.__soloTeleport.onStep(arguments[0], arguments);' + src.slice(anchor.index);

    // ---- Phase 2: restart injection (optional; enables teleport) ----
    // Anchored on the createNewState(...) call that builds the next round's
    // initial state; the saved snapshot is merged into it at round start.
    // Restart-state injection: informed by MIT-licensed Bonk Toolkit by Meleko.
    let restartApplied = false;
    try {
      const scStr = out.match(/[A-Za-z]\[...(\[[0-9]{1,4}\]){2}\]\(\[\{/);
      const nums = scStr && scStr[0].match(/[0-9]{1,4}/g);
      const sci = nums && nums[nums.length - 1];
      if (!sci) throw new Error('state expression missing');
      const re = new RegExp(`[A-Za-z0-9\\$_]{2,8}\\[[0-9]{1,4}\\]=[A-Za-z0-9\\$_]{2,8}\\[[0-9]{1,4}\\]\\[[A-Za-z0-9\\$_]{2,8}\\[[0-9]{1,4}\\]\\[${sci}\\]\\].+?(?=;);`);
      const m = out.match(re);
      if (!m) throw new Error('createNewState call not found');
      const stateVar = m[0].split(']')[0] + ']';
      const injection = `try{window.__bonkState=${stateVar};}catch(e){}if(window.__soloTeleport.savedState){const dst=${stateVar}, snap=window.__soloTeleport.savedState; if(dst && snap){dst.discs=snap.discs;dst.discDeaths=snap.discDeaths;dst.ftu=30;dst.physics=snap.physics;dst.seed=snap.seed;dst.rc=snap.rc;if(snap.scores && dst.scores)dst.scores=snap.scores;dst.capZones=snap.capZones;dst.projectiles=snap.projectiles;if(snap.ms)dst.ms=snap.ms;window.__soloTeleport.savedState=null;if(window.__soloTeleport.trace)window.__soloTeleport.trace('modified snapshot applied at start hook');window.__soloTeleport.status='Snapshot applied to host restart. Verify other clients.';}}`;
      const at = m.index + m[0].length;
      out = out.slice(0, at) + injection + out.slice(at);
      restartApplied = true;
      note('restart hook inserted after createNewState @' + at + ' (state var ' + stateVar + ')');
    } catch (e) {
      note('restart hook skipped: ' + e.message);
    }

    // ---- Phase 3: free-join hook (optional) ----
    // Capture the game's existing player-state handler instead of needing Bonk Host.
    const freeJoinAnchor = "{a:0.0};";
    const fjCount = out.split(freeJoinAnchor).length - 1;
    report.anchors.push('freeJoin anchor: ' + fjCount + ' match(es)');
    if (fjCount === 1) {
      const at = out.indexOf(freeJoinAnchor) + freeJoinAnchor.length;
      out = out.slice(0, at) + "window.__soloTeleport.freeJoin.core=this;" + out.slice(at);
      mod.freeJoin.hook = true;
      note('standalone free-join hook installed');
    } else {
      mod.freeJoin.hook = false;
      note('standalone free-join hook not found; feature disabled');
    }

    // ---- Phase 3.5: gravity hook (optional) ----
    // Anchors verified against the 2024-04-10 alpha2s snapshot (archived in
    // kookywarrior/all-bonkio-scripts): the Box2D world is created with a
    // (0,20) gravity vector and re-pinned to (0,20) at round start. We make
    // both sites read window.__stGravityY, and capture the engine's own
    // gravity-setter call in a closure so runtime changes apply immediately
    // even though the method names live in the obfuscation string table.
    try {
      const gCreate = /new [A-Za-z0-9_$]{1,8}\[[0-9]{1,4}\]\(new [A-Za-z0-9_$]{1,8}\[[0-9]{1,4}\]\(0,20\)\)/;
      const gc = out.match(gCreate);
      report.anchors.push('gravity create: ' + (gc ? 1 : 0) + ' match(es)');
      if (gc) {
        out = out.slice(0, gc.index) + gc[0].replace('(0,20)', '(0,window.__stGravityY==null?20:window.__stGravityY)') + out.slice(gc.index + gc[0].length);
        note('gravity create site patched @' + gc.index);
      } else note('gravity create site not found; engine default kept');
      const gReset = /if\(.{1,260}?!=\s*20\)\{.{1,260}?new\s+[A-Za-z0-9_$]{1,8}\[[0-9]{1,4}\]\(0,20\)\);/;
      const gr = out.match(gReset);
      report.anchors.push('gravity reset: ' + (gr ? 1 : 0) + ' match(es)');
      if (gr) {
        const gCap = /([A-Za-z0-9_$]{1,8}\[[0-9]{1,4}\])\[([A-Za-z0-9_$]{1,8}\[[0-9]{1,4}\](?:\[[0-9]{1,4}\])?)\]\(new ([A-Za-z0-9_$]{1,8}\[[0-9]{1,4}\])\(0,20\)\)/.exec(gr[0]);
        if (gCap) {
          let seg = gr[0].replace(/\!=\s*20\)/, '!=(window.__stGravityY==null?20:window.__stGravityY))');
          seg = seg.replace('(0,20)', '(0,window.__stGravityY==null?20:window.__stGravityY)');
          seg += 'try{window.__stGravity={set:function(y){window.__stGravityY=y;try{' + gCap[1] + '[' + gCap[2] + '](new ' + gCap[3] + '(0,y));}catch(e){}}};}catch(e){}';
          out = out.slice(0, gr.index) + seg + out.slice(gr.index + gr[0].length);
          note('gravity reset patched + runtime setter captured @' + gr.index + ' (' + gCap[1] + '[' + gCap[2] + '])');
        } else note('gravity reset found but setter capture pattern failed');
      } else note('gravity reset site not found; next-round fallback only');
    } catch (e) {
      note('gravity hook skipped: ' + e.message);
    }

    // ---- Phase 4: syntax check (fail open) ----
    // A structural mistake in our own edit must not brick the game: if the
    // patched source no longer parses but the stock source does, load stock.
    try {
      new Function(out);
      report.syntax = 'ok';
    } catch (e) {
      report.syntax = 'failed: ' + e.message;
      let originalParses = false;
      try { new Function(src); originalParses = true; } catch (_) {}
      if (originalParses) {
        report.reverted = true;
        mod.status = 'Patch produced invalid code; stock game loaded instead. ' + e.message;
        mod.log('patch reverted after syntax failure', e.message);
        update();
        return null;
      }
      note('syntax check unreliable (stock source also fails); keeping patched output');
    }

    mod.patched = true;
    mod.restartReady = restartApplied;
    if (restartApplied) mod.status = 'Host restart hook installed. Create a private room.';
    else mod.status = 'Step hook installed; teleport restart unavailable (see Diagnostics).';
    update();
    return out;
  }
  // Register with the community injector protocol. If another loader handles the
  // game first it will call this; otherwise our own loader runs the same registry.
  if (!Array.isArray(window.bonkCodeInjectors)) window.bonkCodeInjectors = [];
  const ourInjector = src => { try { const out=patch(src); return typeof out === 'string' ? out : src; } catch (e) { console.error('[Bonk menu] patch failed',e); return src; } };
  window.bonkCodeInjectors.push(ourInjector);
  mod.compat = { attempted: 0, applied: 0, failed: 0 };
  function applyRegistered(src) {
    if (mod.patched) { mod.log('applyRegistered: already patched, skipping'); return src; }
    let out=src;
    const list=Array.isArray(window.bonkCodeInjectors) ? [...window.bonkCodeInjectors] : [ourInjector];
    mod.compat = {attempted:0,applied:0,failed:0};
    for (const fn of list) {
      if (typeof fn !== 'function') continue;
      mod.compat.attempted++;
      try { const next=fn(out); if (typeof next !== 'string') throw new TypeError('Injector must return source text'); if (next !== out) mod.compat.applied++; out=next; }
      catch(e){mod.compat.failed++; console.error('[Bonk menu] another injector failed',e);}
    }
    mod.log("injector results",mod.compat);
    return out;
  }
  // RequireJS normally inserts alpha2s as a script. Fetch it locally and add one hook.
  for (const name of ['appendChild', 'insertBefore']) {
    const original = Node.prototype[name];
    Node.prototype[name] = function (node) {
      if (!mod.patched && node && node.tagName === 'SCRIPT' && /\/alpha2s\.js(?:[?#]|$)/.test(node.src || '')) {
        try {
          const url = node.src, req = new XMLHttpRequest();
          req.open('GET', url, false); req.send();
          const code = req.status === 200 ? applyRegistered(req.responseText) : null;
          if (code) {
            node.removeAttribute('src'); node.removeAttribute('async');
            node.textContent = code + '\n//# sourceURL=' + url + '#solo-teleport';
            const result = original.apply(this, arguments);
            setTimeout(() => node.dispatchEvent(new Event('load')), 0);
            return result;
          }
        } catch (e) { mod.status = 'Hook error: ' + e.message; update(); }
      }
      return original.apply(this, arguments);
    };
  }
  var label, globalLabel, lastStatus; // var: update() may run before this line executes (TDZ-safe)
  function update() { if (label) label.textContent = mod.status; if (globalLabel) globalLabel.textContent = mod.status; if (lastStatus !== mod.status) { lastStatus = mod.status; mod.log("status", mod.status); } }
  function mount() {
    if (!document.body) return setTimeout(mount, 100);
    const box = document.createElement('div');
    box.id = 'st-panel';
    Object.assign(box.style, {position:'fixed', top:'20px', right:'20px', zIndex:'2147483647', width:'720px', maxWidth:'calc(100vw - 40px)', color:'#f5f6f8', font:'14px/1.45 system-ui, -apple-system, sans-serif', border:'1px solid #ffffff16', borderRadius:'14px', boxShadow:'0 16px 52px #0009', background:'#151e1f', overflow:'auto', resize:'both', minWidth:'260px', minHeight:'58px', maxHeight:'calc(100vh - 40px)'});
    box.innerHTML = `<style>
#st-panel *{box-sizing:border-box} #st-panel [hidden]{display:none!important}
#st-panel{container-type:inline-size;color-scheme:dark}
#st-panel .st-header{display:flex;align-items:center;gap:12px;padding:17px 20px;border-bottom:1px solid #2d4265;background:#0b1528;cursor:grab}
#st-panel .st-mark{display:grid;place-items:center;width:38px;height:38px;border-radius:12px;background:#91d4ff;color:#0a203b;font-size:19px;box-shadow:0 0 24px #91d4ff29}
#st-panel .st-title{flex:1;line-height:1.2} #st-panel .st-title strong{display:block;font-size:15px;font-weight:750;letter-spacing:.01em;color:#eef5ff} #st-panel .st-title small{display:block;margin-top:4px;color:#a1b6d2;font-size:11px}
#st-panel button{font:600 12px system-ui,-apple-system,sans-serif;cursor:pointer;transition:background .16s,border-color .16s,color .16s}
#st-panel #st-toggle{width:34px;height:34px;border:1px solid #345073;border-radius:10px;background:#152741;color:#d7e9fd;font-size:19px}
#st-panel button:focus-visible,#st-panel input:focus-visible,#st-panel select:focus-visible,#st-panel textarea:focus-visible{outline:2px solid #91d4ff;outline-offset:2px}
#st-panel .st-content{display:grid;grid-template-columns:164px minmax(0,1fr)}
#st-panel .st-nav{grid-column:1;grid-row:1;display:flex;flex-direction:column;gap:5px;padding:18px 10px;border-right:1px solid #2d4265;background:#091529;min-height:420px}
#st-panel .st-tab{display:flex;align-items:center;gap:10px;width:100%;border:1px solid transparent;border-radius:9px;padding:10px;color:#b3c5df;background:transparent;text-align:left}
#st-panel .st-tab::before{display:grid;place-items:center;width:21px;height:21px;border-radius:6px;background:#172b47;color:#b6cee9;font-size:11px;font-weight:700}
#st-panel [data-nav=teleport]::before{content:'⌖'} #st-panel [data-nav=gameplay]::before{content:'◇'} #st-panel [data-nav=chat]::before{content:'≡'} #st-panel [data-nav=display]::before{content:'▣'} #st-panel [data-nav=diagnostics]::before{content:'⌁'} #st-panel [data-nav=network]::before{content:'◉'} #st-panel [data-nav=visuals]::before{content:'◈'} #st-panel [data-nav=rooms]::before{content:'⌸'}
#st-panel .st-tab:hover{background:#142742;color:#fff} #st-panel .st-tab.active{background:#162d49;border-color:#3c6b99;color:#d8edff} #st-panel .st-tab.active::before{background:#91d4ff;color:#0a203b}
#st-panel .st-layout,#st-panel .st-utility,#st-panel .st-trace{grid-column:2;grid-row:1;min-width:0;margin:0;padding:24px 25px;background:#091222b0;border:0;border-radius:0}
#st-panel .ui-header{margin-bottom:20px} #st-panel .ui-eyebrow{color:#91d4ff;font:700 10px system-ui;letter-spacing:.11em;text-transform:uppercase} #st-panel .ui-title{margin:6px 0;font-size:23px;line-height:1.15;font-weight:750;letter-spacing:-.035em;color:#eef5ff} #st-panel .ui-desc{margin:0;color:#b4c6df;font-size:12px;line-height:1.5}
#st-panel .ui-card{border:1px solid #2d4265;border-radius:12px;background:#102039e6;padding:15px;margin-top:10px;min-width:0}
#st-panel .ui-cardhead{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:11px} #st-panel .ui-cardhead strong{color:#edf5ff;font-size:13px} #st-panel .ui-cardhead span{color:#a4bddb;font-size:11px}
#st-panel .ui-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px} #st-panel .ui-grid .ui-card{margin-top:0}
#st-panel .ui-row{display:flex;align-items:center;flex-wrap:wrap;gap:7px} #st-panel .ui-row + .ui-row{margin-top:9px}
#st-panel .ui-stack{display:flex;flex-direction:column;gap:9px} #st-panel .ui-note{margin:9px 0 0;color:#b4c6df;font-size:11px;line-height:1.5} #st-panel .ui-warning{color:#edc989}
#st-panel .ui-label{display:flex;align-items:center;gap:7px;color:#bfd1e8;font-size:11px;font-weight:600}
#st-panel .st-main button,#st-panel .st-utility button,#st-panel .st-trace button{min-height:35px;margin:0;padding:8px 11px;border:1px solid #3b5a82;border-radius:8px;background:#172c49;color:#e6f1ff}
#st-panel .st-main button:hover,#st-panel .st-utility button:hover,#st-panel .st-trace button:hover{border-color:#6fa3d2;background:#203d61} #st-panel .st-main #st-tp{background:#91d4ff;border-color:#91d4ff;color:#0c2138}
#st-panel input,#st-panel select,#st-panel textarea{min-width:0;border:1px solid #3b5a82!important;border-radius:8px;background:#0b172b!important;color:#e9f3ff!important;font:12px system-ui;padding:9px;outline-offset:2px} #st-panel textarea{resize:vertical}
#st-panel button[data-switch]{position:relative;padding-right:45px!important;text-align:left} #st-panel button[data-switch]::after{content:'';position:absolute;right:10px;top:50%;width:26px;height:15px;border-radius:9px;transform:translateY(-50%);background:radial-gradient(circle at 7px 7.5px,#a6bdd8 0 4px,transparent 4.5px),#304866} #st-panel button[data-switch=on]::after{background:radial-gradient(circle at 19px 7.5px,#10203a 0 4px,transparent 4.5px),#91d4ff} #st-panel button[data-switch=on]{border-color:#699fce;color:#d9edff}
#st-panel .st-tracehead b{flex-basis:100%;color:#bdd4ed;font-size:11px;letter-spacing:.04em}
#st-panel .ui-modules{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px} #st-panel .ui-modules button{width:100%;min-height:40px}
#st-panel #st-debug,#st-panel #st-activity,#st-panel #st-ip-list,#st-panel #st-patch-report{margin:0;padding:10px;border:1px solid #304b6f;border-radius:8px;background:#0b172b!important;color:#aac8e9;font:11px/1.5 ui-monospace,monospace;overflow-wrap:anywhere;white-space:pre-wrap} #st-panel #st-status,#st-panel #st-ping-status{margin:0;color:#dbe9fb;font-size:12px}
#st-panel .st-foot{grid-column:1/-1;grid-row:2;display:flex;justify-content:space-between;gap:10px;padding:10px 18px;border-top:1px solid #2d4265;background:#091529;color:#9db6d5;font:10px ui-monospace,monospace} #st-panel #st-global-status{text-align:right;color:#adcfff;overflow-wrap:anywhere}
@container (max-width:600px){#st-panel .st-content{display:block} #st-panel .st-nav{flex-direction:row;flex-wrap:nowrap!important;min-height:0;overflow-x:auto;border-right:0;border-bottom:1px solid #2d4265;padding:8px} #st-panel .st-tab{width:auto;flex:none;white-space:nowrap} #st-panel .st-layout,#st-panel .st-utility,#st-panel .st-trace{padding:18px}}
@container (max-width:390px){#st-panel .ui-grid,#st-panel .ui-modules{grid-template-columns:1fr} #st-panel .ui-title{font-size:20px}}

    
/* Midnight theme overlay */
/* Presentation only. Matches the existing #st-panel shell and safe utility pages. */
#st-panel {
  --bg: #091222;
  --rail: #0b1528;
  --surface: #102039;
  --border: #2d4265;
  --ink: #eef5ff;
  --muted: #b4c6df;
  --accent: #91d4ff;
  font: 14px/1.45 system-ui, sans-serif;
  color: var(--ink);
  color-scheme: dark;
  background: var(--bg) !important;
  border: 1px solid var(--border) !important;
  border-radius: 15px !important;
  overflow: hidden;
  container-type: inline-size;
}
#st-panel *, #st-panel *::before { box-sizing: border-box; }
#st-panel [hidden] { display: none !important; }
#st-panel button { font: inherit; }
#st-panel button:focus-visible,
#st-panel input:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
#st-panel .st-header {
  display: flex; align-items: center; gap: 12px; min-height: 65px;
  padding: 11px 15px; background: var(--rail); border-bottom: 1px solid var(--border);
}
#st-panel .st-mark {
  display: grid; place-items: center; width: 35px; height: 35px; flex: 0 0 35px;
  margin: 0; border-radius: 9px; background: var(--accent); color: #07192a;
  box-shadow: none; font-size: 15px; font-weight: 800;
}
#st-panel .st-title { flex: 1; min-width: 0; }
#st-panel .st-title strong { display: block; color: var(--ink); font-size: 15px; font-weight: 720; }
#st-panel .st-title small { display: block; color: var(--muted); font-size: 11px; }
#st-panel #st-toggle {
  border: 1px solid var(--border); border-radius: 8px; background: var(--surface);
  color: var(--ink); min-width: 34px; min-height: 34px; cursor: pointer;
}
#st-panel .st-content { display: grid; grid-template-columns: 134px minmax(0, 1fr); }
#st-panel .st-nav {
  grid-column: 1; grid-row: 1; display: flex; flex-direction: column; gap: 4px;
  padding: 12px 8px; min-height: 0; margin: 0;
  background: var(--rail); border-right: 1px solid var(--border);
}
#st-panel .st-tab {
  display: flex; align-items: center; gap: 8px; min-height: 36px; width: 100%;
  border: 1px solid transparent; border-radius: 7px; padding: 6px 9px;
  text-align: left; background: transparent; color: var(--muted); cursor: pointer;
}
#st-panel .st-tab:hover { background: var(--surface); color: var(--ink); }
#st-panel .st-tab.active, #st-panel .st-tab[aria-current="page"] {
  border-color: #3c6b99; background: #162d49; color: var(--accent);
}
#st-panel .st-tab.active::before { background: transparent; color: inherit; }
#st-panel :is([data-page="display"], [data-page="chat"], [data-page="visuals"]) {
  grid-column: 2; grid-row: 1; min-width: 0; padding: 16px; margin: 0;
  background: var(--bg);
}
#st-panel :is([data-page="display"], [data-page="chat"], [data-page="visuals"]) .ui-header { margin: 0 0 13px; }
#st-panel :is([data-page="display"], [data-page="chat"], [data-page="visuals"]) .ui-eyebrow {
  color: var(--accent); font: 650 10px/1.35 ui-monospace, monospace;
  text-transform: uppercase; letter-spacing: .12em;
}
#st-panel :is([data-page="display"], [data-page="chat"], [data-page="visuals"]) .ui-title {
  color: var(--ink); margin: 2px 0 3px; font-size: 23px; line-height: 1.15; font-weight: 700;
}
#st-panel :is([data-page="display"], [data-page="chat"], [data-page="visuals"]) .ui-desc {
  color: var(--muted); font-size: 12px; margin: 0;
}
#st-panel :is([data-page="display"], [data-page="chat"], [data-page="visuals"]) .ui-card {
  min-width: 0; margin: 0 0 9px; border: 1px solid var(--border); border-radius: 9px;
  background: var(--surface); padding: 10px 12px;
}
#st-panel :is([data-page="display"], [data-page="chat"], [data-page="visuals"]) .ui-cardhead {
  display: flex; justify-content: space-between; gap: 8px; margin: 0 0 4px; color: var(--ink);
}
#st-panel .st-foot {
  grid-column: 1/-1; grid-row: 2; display: flex; justify-content: space-between; gap: 8px;
  padding: 8px 14px; border-top: 1px solid var(--border); background: var(--rail);
  color: var(--muted); font: 11px/1.35 ui-monospace, monospace;
}
@container (max-width: 490px) {
  #st-panel .st-content { display: block; }
  #st-panel .st-nav {
    flex-direction: row; overflow-x: auto; padding: 7px;
    border-right: 0; border-bottom: 1px solid var(--border);
  }
  #st-panel .st-tab { flex: 0 0 auto; width: auto; min-height: 32px; }
  #st-panel :is([data-page="display"], [data-page="chat"], [data-page="visuals"]) { padding: 12px; }
}

/* Painted behind the menu; animations never intercept clicks. */
#st-panel {
  isolation: isolate;
  border-color: #365a88 !important;
  box-shadow: 0 18px 58px #020711aa, inset 0 1px #a5d9ff22;
  background:
    url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22320%22%20height%3D%22200%22%20fill%3D%22%23b9ddff%22%3E%3Ccircle%20cx%3D%2274%22%20cy%3D%22118%22%20r%3D%220.58%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%2223%22%20cy%3D%2254%22%20r%3D%220.38%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22111%22%20cy%3D%22154%22%20r%3D%220.92%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%228%22%20cy%3D%2286%22%20r%3D%220.72%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22175%22%20cy%3D%226%22%20r%3D%220.72%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22190%22%20cy%3D%22143%22%20r%3D%220.92%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22301%22%20cy%3D%22178%22%20r%3D%220.38%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22116%22%20cy%3D%2239%22%20r%3D%220.72%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22138%22%20cy%3D%22148%22%20r%3D%220.92%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22215%22%20cy%3D%2224%22%20r%3D%220.92%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%2212%22%20cy%3D%22176%22%20r%3D%220.38%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%22300%22%20cy%3D%2290%22%20r%3D%220.92%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22133%22%20cy%3D%22110%22%20r%3D%220.58%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%2218%22%20cy%3D%2235%22%20r%3D%220.5%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22173%22%20cy%3D%22155%22%20r%3D%220.58%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%2230%22%20cy%3D%22182%22%20r%3D%220.92%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22169%22%20cy%3D%22160%22%20r%3D%220.38%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%2248%22%20cy%3D%2239%22%20r%3D%220.72%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%2286%22%20cy%3D%22120%22%20r%3D%220.72%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22151%22%20cy%3D%22150%22%20r%3D%220.38%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%2270%22%20cy%3D%2297%22%20r%3D%220.5%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22192%22%20cy%3D%223%22%20r%3D%220.72%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22256%22%20cy%3D%22156%22%20r%3D%220.92%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22191%22%20cy%3D%2263%22%20r%3D%220.38%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%2275%22%20cy%3D%22166%22%20r%3D%220.58%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%22183%22%20cy%3D%227%22%20r%3D%220.38%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%22272%22%20cy%3D%22111%22%20r%3D%220.38%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%2215%22%20cy%3D%2235%22%20r%3D%220.72%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22312%22%20cy%3D%2214%22%20r%3D%220.92%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22220%22%20cy%3D%2265%22%20r%3D%220.72%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22108%22%20cy%3D%2236%22%20r%3D%220.5%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22299%22%20cy%3D%2285%22%20r%3D%220.5%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22147%22%20cy%3D%22159%22%20r%3D%220.72%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%2261%22%20cy%3D%2294%22%20r%3D%220.38%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%22154%22%20cy%3D%22143%22%20r%3D%220.92%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%22239%22%20cy%3D%2223%22%20r%3D%220.5%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22296%22%20cy%3D%2273%22%20r%3D%220.38%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22105%22%20cy%3D%22157%22%20r%3D%220.5%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22113%22%20cy%3D%22109%22%20r%3D%220.5%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22262%22%20cy%3D%22100%22%20r%3D%220.38%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%2292%22%20cy%3D%22185%22%20r%3D%220.58%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%2292%22%20cy%3D%2243%22%20r%3D%220.72%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%22206%22%20cy%3D%2265%22%20r%3D%220.5%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22155%22%20cy%3D%223%22%20r%3D%220.72%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%22163%22%20cy%3D%2286%22%20r%3D%220.38%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22197%22%20cy%3D%22185%22%20r%3D%220.58%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22116%22%20cy%3D%22113%22%20r%3D%220.5%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%2286%22%20cy%3D%2228%22%20r%3D%220.58%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22270%22%20cy%3D%2273%22%20r%3D%220.72%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22200%22%20cy%3D%2241%22%20r%3D%220.5%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22201%22%20cy%3D%2251%22%20r%3D%220.92%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22102%22%20cy%3D%22161%22%20r%3D%220.92%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%2246%22%20cy%3D%22126%22%20r%3D%220.38%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%2290%22%20cy%3D%22112%22%20r%3D%220.72%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22315%22%20cy%3D%22104%22%20r%3D%220.72%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22158%22%20cy%3D%2280%22%20r%3D%220.5%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22214%22%20cy%3D%2257%22%20r%3D%220.58%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22140%22%20cy%3D%2226%22%20r%3D%220.38%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%22170%22%20cy%3D%2218%22%20r%3D%220.58%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22111%22%20cy%3D%2290%22%20r%3D%220.72%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22223%22%20cy%3D%22184%22%20r%3D%220.72%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%22254%22%20cy%3D%2217%22%20r%3D%220.5%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22290%22%20cy%3D%22178%22%20r%3D%220.92%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%2246%22%20cy%3D%2247%22%20r%3D%220.38%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22297%22%20cy%3D%2253%22%20r%3D%220.58%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%2287%22%20cy%3D%2232%22%20r%3D%220.72%22%20opacity%3D%220.67%22%2F%3E%3Ccircle%20cx%3D%22291%22%20cy%3D%2231%22%20r%3D%220.5%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%2266%22%20cy%3D%22193%22%20r%3D%220.58%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22127%22%20cy%3D%2245%22%20r%3D%220.5%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22251%22%20cy%3D%223%22%20r%3D%220.38%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%2216%22%20cy%3D%22104%22%20r%3D%220.58%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%2242%22%20cy%3D%22185%22%20r%3D%220.5%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%2252%22%20cy%3D%22171%22%20r%3D%220.38%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%2249%22%20cy%3D%22100%22%20r%3D%220.58%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%2280%22%20cy%3D%22192%22%20r%3D%220.72%22%20opacity%3D%220.54%22%2F%3E%3Ccircle%20cx%3D%22161%22%20cy%3D%22133%22%20r%3D%220.58%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22147%22%20cy%3D%22103%22%20r%3D%220.5%22%20opacity%3D%220.39%22%2F%3E%3Ccircle%20cx%3D%22177%22%20cy%3D%2223%22%20r%3D%220.58%22%20opacity%3D%220.27%22%2F%3E%3Ccircle%20cx%3D%22188%22%20cy%3D%2261%22%20r%3D%220.38%22%20opacity%3D%220.67%22%2F%3E%3C%2Fsvg%3E"),
    radial-gradient(ellipse at 87% 2%, #234879 0%, #142442 30%, transparent 62%),
    radial-gradient(ellipse at 30% 105%, #16274e, transparent 63%),
    #080f20 !important;
  background-size: 320px 200px, auto, auto, auto !important;
}
#st-panel::before, #st-panel::after {
  content: ""; pointer-events: none; position: absolute; z-index: -1;
  top: 0; left: 0; width: 108px; height: 2px; opacity: 0;
  background: linear-gradient(90deg, transparent, #62aaff55 52%, #d4efff 95%);
  border-radius: 100%; filter: drop-shadow(0 0 4px #a8deff);
  animation: bonk-night-meteor 12s linear infinite;
}
#st-panel::after { left: 52%; animation-delay: 5.4s; width: 80px; }
@keyframes bonk-night-meteor {
  0%, 74% { opacity: 0; transform: translate(-75px, -43px) rotate(34deg); }
  76% { opacity: .8; }
  83% { opacity: .68; }
  87%, 100% { opacity: 0; transform: translate(335px, 232px) rotate(34deg); }
}
#st-panel .st-header { background: #0a162be8; }
#st-panel .st-nav { background: #0b1529dc; }
#st-panel .st-foot { background: #081426e8; }
#st-panel .st-mark {
  background: linear-gradient(145deg,#c7e9ff,#65b7ff 72%);
  box-shadow: 0 0 17px #68b7ff45; color: #0a203b;
}
#st-panel :is([data-page="display"], [data-page="chat"], [data-page="visuals"]) {
  background: transparent;
}
#st-panel :is([data-page="display"], [data-page="chat"], [data-page="visuals"]) .ui-card {
  background: linear-gradient(160deg, #132644dd, #101c34ed);
}
@media (prefers-reduced-motion: reduce) {
  #st-panel::before, #st-panel::after { animation: none; }
  #st-panel * { transition: none !important; }
}

/* Reviewed Midnight mockup: shared menu presentation only. */
#st-panel {
  --night-line: rgb(145 212 255 / 13%);
  --night-line-strong: rgb(145 212 255 / 24%);
  --night-muted: #b4c6df;
  --night-text: #eef5ff;
  --night-focus: #b5e5ff;
}
#st-panel .st-header {
  background: rgb(7 16 30 / 78%);
  border-bottom-color: var(--night-line);
}
#st-panel .st-title strong {
  color: var(--night-text);
  letter-spacing: -.01em;
}
#st-panel .st-title small { color: var(--night-muted); }
#st-panel .st-nav {
  background: rgb(8 18 33 / 68%);
  border-color: var(--night-line);
}
#st-panel .st-tab {
  position: relative;
  color: var(--night-muted);
}
#st-panel .st-tab:hover {
  background: rgb(19 39 65 / 75%);
  color: var(--night-text);
}
#st-panel .st-tab.active,
#st-panel .st-tab[aria-current="page"],
#st-panel .st-tab[aria-selected="true"] {
  border-color: rgb(103 164 216 / 23%);
  color: #d9f1ff;
  background: linear-gradient(90deg, rgb(42 86 130 / 40%), rgb(20 45 73 / 70%));
}
#st-panel .st-tab.active::before { color: #d9f1ff; }
#st-panel .st-tab.active::after,
#st-panel .st-tab[aria-current="page"]::after,
#st-panel .st-tab[aria-selected="true"]::after {
  content: "";
  position: absolute;
  inset: 7px auto 7px -1px;
  width: 2px;
  border-radius: 0 3px 3px 0;
  background: var(--accent);
  pointer-events: none;
}
#st-panel .st-layout,
#st-panel .st-utility,
#st-panel .st-trace {
  min-width: 0;
  background: rgb(8 17 31 / 13%);
}
#st-panel :is(.st-layout,.st-utility,.st-trace) .ui-header { margin-bottom: 15px; }
#st-panel :is(.st-layout,.st-utility,.st-trace) .ui-eyebrow {
  color: #91d4ff;
  letter-spacing: .12em;
}
#st-panel :is(.st-layout,.st-utility,.st-trace) .ui-title {
  color: var(--night-text);
  font-size: 23px;
  line-height: 1.15;
  letter-spacing: -.03em;
}
#st-panel :is(.st-layout,.st-utility,.st-trace) .ui-desc,
#st-panel :is(.st-layout,.st-utility,.st-trace) .ui-note {
  color: var(--night-muted);
}
#st-panel :is(.st-layout,.st-utility,.st-trace) .ui-note.ui-warning { color: #edc989; }
#st-panel :is(.st-layout,.st-utility,.st-trace) .ui-card {
  background: rgb(13 27 47 / 47%);
  border-color: var(--night-line);
  border-radius: 9px;
  padding: 10px 12px;
}
#st-panel :is(.st-layout,.st-utility,.st-trace) .ui-cardhead {
  border-bottom: 1px solid var(--night-line);
  padding-bottom: 6px;
  margin-bottom: 8px;
}
#st-panel :is(.st-layout,.st-utility,.st-trace) .ui-cardhead strong { color: var(--night-text); }
#st-panel :is(button,input,select,textarea):focus-visible {
  outline-color: var(--night-focus);
}
#st-panel .st-foot { border-color: var(--night-line); }
@container (max-width: 600px) {
  #st-panel .st-nav {
    flex-direction: row;
    overflow-x: auto;
    border-right: 0;
    border-bottom: 1px solid var(--night-line);
    scrollbar-width: thin;
    scrollbar-color: #385978 transparent;
  }
  #st-panel .st-tab.active::after,
  #st-panel .st-tab[aria-current="page"]::after,
  #st-panel .st-tab[aria-selected="true"]::after {
    inset: auto 9px 0;
    width: auto;
    height: 2px;
    border-radius: 3px 3px 0 0;
  }
}

/* Let the starfield show through every menu section instead of leaving opaque legacy panels. */
#st-panel > .st-content,
#st-panel .st-layout,
#st-panel .st-utility,
#st-panel .st-trace,
#st-panel [data-page] {
  background: transparent !important;
}
#st-panel .st-header,
#st-panel .st-nav,
#st-panel .st-foot {
  background: rgb(8 15 32 / 76%) !important;
  backdrop-filter: blur(5px);
}
#st-panel .ui-card {
  background: rgb(8 18 34 / 34%) !important;
  border-color: rgb(89 133 180 / 48%);
}
#st-panel #st-debug,
#st-panel #st-activity,
#st-panel #st-ip-list,
#st-panel #st-patch-report {
  background: rgb(8 15 32 / 42%) !important;
}

/* Keep the menu header visible in a short or resized window. */
#st-panel {
  display: flex;
  flex-direction: column;
  overflow: hidden !important;
}
#st-panel > .st-header { flex: 0 0 auto; }
#st-panel > .st-content {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
}
</style><div class="st-header"><span class="st-mark">✦</span><span class="st-title"><strong>Bonk menu</strong><small>Private room tools</small></span><button id="st-all-off" title="Turn every behavioral module off at once" aria-label="All modules off" style="font-size:12px">⏹</button><button id="st-toggle" title="Collapse menu" aria-label="Collapse menu">−</button></div><div class="st-content"><div class="st-nav" style="flex-wrap:wrap" role="tablist" aria-label="Menu sections"><button class="st-tab active" data-nav="teleport" role="tab">Teleport</button><button class="st-tab" data-nav="gameplay" role="tab">Gameplay</button><button class="st-tab" data-nav="chat" role="tab">Chat</button><button class="st-tab" data-nav="display" role="tab">Display</button><button class="st-tab" data-nav="diagnostics" role="tab">Diagnostics</button><button class="st-tab" data-nav="network" role="tab">Network</button><button class="st-tab" data-nav="visuals" role="tab">Visuals</button><button class="st-tab" data-nav="rooms" role="tab">Rooms</button></div><div class="st-layout" data-page="teleport"><div class="st-side"><b>Teleport</b><small>Test mode</small></div><div class="st-main"><div class="st-heading">Click Teleport <small> | Experimental host tool</small></div><p class="st-tip">Private room with consenting players. Calibrate by clicking your ball in two positions.</p><div class="st-actions"><button id="st-cal">Calibrate</button><button id="st-tp">Click to teleport</button><button id="st-pick">Pick coordinates: off</button><button id="st-grid">Coordinate grid: off</button><label>Checkpoint <select id="st-slot"><option value="1">Slot 1</option><option value="2">Slot 2</option><option value="3">Slot 3</option></select></label><button id="st-check-save">Save checkpoint</button><button id="st-check-go">Return to checkpoint</button></div><div style="margin-top:10px"><label>X <input id="st-x" type="number" step="any" style="width:70px"></label> <label>Y <input id="st-y" type="number" step="any" style="width:70px"></label> <button id="st-coord-go">Go to coordinates</button><div id="st-tp-history" style="margin-top:4px"></div></div><div style="margin-top:10px"><label>Nudge distance <input id="st-nudge-distance" type="number" value="1" min="0.1" max="25" step="0.1" style="width:70px"></label> <button id="st-nudge-left">←</button><button id="st-nudge-right">→</button><button id="st-nudge-up">↑</button><button id="st-nudge-down">↓</button></div><p class="st-caption">STATUS</p><p id="st-status"></p><p id="st-debug"></p></div></div><div class="st-utility" data-page="display" hidden><b>DISPLAY &amp; CONTROLS</b><div><button id="st-fullscreen">Fullscreen</button><button id="st-chat">Hide chat</button><button id="st-chatpos">Chat position</button><button id="st-rainbow">Accent: default</button><button id="st-reset-window">Reset window position</button></div><label>Menu key <input id="st-hotkey" readonly title="Click and press a key" value="Delete"></label> <span style="font-size:11px;color:#b6c7cc">Click field, then press a key</span></div><div class="st-utility" data-page="gameplay" hidden><b>EXPERIMENTAL MODULES</b><div><button id="st-ai">Autonomous bot: off</button><button id="st-bow">Bow aimbot: off</button><button id="st-heavy">Auto-heavy: off</button><button id="st-grapple">Auto-grapple: off</button><button id="st-quick">Quick start</button><button id="st-afk">Anti-AFK pulse: off</button><button id="st-trajectory">Trajectory: off</button><label>Launch X <input id="st-launch-x" type="number" value="0" min="-25" max="25" style="width:60px"></label><label>Y <input id="st-launch-y" type="number" value="-10" min="-25" max="25" style="width:60px"></label><button id="st-launch">Launch</button><button id="st-stop">Stop movement</button></div><div style="font-size:11px;color:#bfd0d8;margin-top:6px">Bots: private games with consent. Heavy uses Space; hold G for grapple (Z). Bow: hold Z to aim. Avoid running bots together.</div><label style="display:block;margin-top:8px">Room search <input id="st-room-search" type="text" placeholder="Room name" style="width:150px"></label><div><button id="st-freejoin">Free-join: off</button><span style="font-size:11px;color:#ffcd82"> Experimental; private rooms. Mixed-team games are skipped.</span></div><label style="display:block;margin-top:6px">Heavy mode <select id="st-heavy-mode"><option value="collision">collision predict</option><option value="proximity">proximity only</option><option value="tap">contact tap</option></select></label><div style="margin-top:6px"><button id="st-bow-auto">Bow auto-release: off</button> <label style="font-size:11px;color:#bfd0d8">AFK every <input id="st-afk-secs" type="number" min="15" max="300" value="60" style="width:60px"> s</label></div><div style="margin-top:8px"><button id="st-aimlearn">Aim learning: off</button><button id="st-aimlearn-reset">Reset learning</button><span id="st-aimlearn-stat" style="font-size:11px;color:#bfd0d8">Aim learning: idle</span></div><div style="margin-top:8px"><button id="st-phys-freeze">Freeze all</button><button id="st-phys-burst">Burst</button><button id="st-phys-catapult">Catapult</button><button id="st-phys-scatter">Scatter</button><span style="font-size:11px;color:#ffcd82"> Host restart actions</span></div><div style="margin-top:6px"><label>Gravity <select id="st-gravity"><option value="100">normal</option><option value="50">moon 50%</option><option value="0">zero-g</option><option value="150">heavy 150%</option><option value="-100">reverse</option><option value="custom">custom…</option></select></label> <input id="st-gravity-custom" type="number" min="-300" max="300" value="100" style="width:60px"> <button id="st-gravity-set">Apply gravity</button></div><p id="st-gravity-status" style="font-size:11px;color:#bfd0d8;margin:4px 0 0">Gravity: engine default</p><div style="margin-top:8px"><button id="st-mode-classic">Mode: classic</button><button id="st-mode-zerog">Space ball</button><button id="st-mode-moon">Moon hop</button><button id="st-mode-heavy">Sumo</button><button id="st-mode-chaos">Gravity chaos</button><button id="st-mode-boost">Boost mode</button></div><p id="st-mode-status" style="font-size:11px;color:#bfd0d8;margin:4px 0 0">Game mode: classic</p><p style="margin:8px 0 4px">Room activity</p><div id="st-activity" style="max-height:70px;overflow:auto;background:#101d27aa;font:11px monospace;padding:5px">No events yet</div></div><div class="st-utility" data-page="chat" hidden><b>CHAT TOOLS</b><div><button id="st-highlight">Chat highlights: off</button></div><p style="color:#bfd0d8;font-size:12px">Save a message, then insert it into chat. You send it yourself.</p><input id="st-macro" type="text" maxlength="150" placeholder="Write a chat macro" style="width:min(270px,85%)"><button id="st-save-macro">Save</button><button id="st-insert-macro">Insert into chat</button><p style="font-size:12px;color:#b6c7cc">Local notes</p><textarea id="st-notes" maxlength="3000" placeholder="Private notes stored in this browser" style="width:95%;height:70px;background:#17232a;color:#fff"></textarea><button id="st-save-notes">Save notes</button><div id="st-macrobar" style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px"></div><p style="font-size:11px;color:#b6c7cc;margin-top:6px">Quick macros: F1–F6 (click to set, then click to insert).</p><div style="margin-top:8px"><button id="st-wheel">Quick wheel: off</button> <span style="font-size:11px;color:#b6c7cc">Hold Insert, point at a message, release to send it.</span></div><div id="st-wheelbar" style="display:flex;gap:5px;flex-wrap:wrap;margin-top:6px"></div><p style="font-size:11px;color:#b6c7cc;margin-top:4px">Wheel slots: click to send now, right-click to edit the text.</p><div style="margin-top:8px"><button id="st-chatgpt">AI assistant: off</button></div><label style="display:block;margin-top:4px;font-size:11px;color:#b6c7cc">API key <input id="st-chatgpt-key" type="password" placeholder="sk-…" style="width:180px"></label><label style="display:block;margin-top:3px;font-size:11px;color:#b6c7cc">Model <input id="st-chatgpt-model" type="text" value="gpt-4o-mini" style="width:120px"> Endpoint <input id="st-chatgpt-endpoint" type="text" value="https://api.openai.com/v1/chat/completions" style="width:230px"></label><label style="display:block;margin-top:3px;font-size:11px;color:#b6c7cc">Trigger word <input id="st-chatgpt-trigger" type="text" value="gpt" style="width:80px"></label><div style="margin-top:8px"><button id="st-translate">Live translate: off</button> <select id="st-translate-lang"><option value="en">English</option><option value="es">Español</option><option value="fr">Français</option><option value="de">Deutsch</option><option value="pt">Português</option><option value="it">Italiano</option><option value="nl">Nederlands</option><option value="ru">Русский</option><option value="ja">日本語</option><option value="ko">한국어</option><option value="zh-CN">中文</option><option value="ar">العربية</option><option value="hi">हिन्दी</option><option value="tr">Türkçe</option><option value="pl">Polski</option></select></div><p id="st-translate-status" style="font-size:11px;color:#bfd0d8;margin:4px 0 0">Translate: off</p></div><div class="st-utility" data-page="network" hidden><b>NETWORK EXPERIMENTS</b><p style="font-size:12px;color:#ffcd82">Private rooms only. Delayed pings can disconnect you. Addresses are sensitive.</p><label>Ping delay ms <input id="st-ping-ms" type="number" min="0" max="2000" value="0"></label><button id="st-ping-set">Apply delay</button><p id="st-ping-status">Ping delay: off</p><button id="st-ip-toggle">IP capture: off</button><button id="st-ip-clear">Clear addresses</button><pre id="st-ip-list" style="max-height:90px;overflow:auto;white-space:pre-wrap;color:#ffdd92">Not capturing</pre></div><div class="st-trace" data-page="diagnostics" hidden><div class="st-tracehead"><b>BUTTON TRACER · OFF</b><button id="st-debug-console">Console: on</button><button id="st-record">Start</button><button id="st-clear">Clear</button><button id="st-copy">Copy</button></div><textarea id="st-trace-log" readonly aria-label="Button trace" placeholder="Start tracing, then press buttons in the game."></textarea><pre id="st-patch-report" style="max-height:140px;overflow:auto;margin-top:10px">Not patched yet.</pre></div><div class="st-utility" data-page="visuals" hidden><b>VISUALS &amp; HUD</b><div><button id="st-esp-lines">ESP lines: off</button><button id="st-esp-rings">Player rings: off</button><button id="st-esp-names">Name tags: off</button><button id="st-hitbox">Hitbox ring: off</button><button id="st-vectors">Velocity vectors: off</button><button id="st-deathline">Death line: off</button><button id="st-arrowpath">Arrow preview: off</button><button id="st-hud">HUD: off</button><button id="st-fps">FPS counter: off</button><button id="st-screenshot">Screenshot</button></div><label style="display:block;margin-top:8px">Zoom <input id="st-zoom" type="range" min="50" max="200" value="100" style="vertical-align:middle"> <span id="st-zoom-val" style="font-size:11px;color:#bfd0d8">100%</span> <button id="st-zoom-reset">Reset</button></label><label style="display:block;margin-top:6px">Dimmer <input id="st-dim" type="range" min="0" max="80" value="0" style="vertical-align:middle"> <span id="st-dim-val" style="font-size:11px;color:#bfd0d8">0%</span></label><label style="display:block;margin-top:6px">Hide player <input id="st-hide-name" type="text" placeholder="username" style="width:150px"> <button id="st-hide-add">Hide</button> <button id="st-hide-clear">Show all</button></label><div style="margin-top:8px"><button id="st-namerainbow">Rainbow name: off</button> <input id="st-namecolor" type="color" value="#ff5f5f" style="width:44px;height:24px;vertical-align:middle"> <button id="st-namecolor-set">Set name color</button> <button id="st-namecolor-reset">Restore name</button></div><div style="margin-top:8px"><button id="st-acc-capture">Account capture: off</button> <input id="st-acc-pass" type="password" placeholder="master passphrase" style="width:150px"> <button id="st-acc-unlock">Unlock / set</button> <button id="st-acc-export">Export vault</button> <button id="st-acc-import">Import vault</button> <input id="st-acc-import-file" type="file" accept="application/json,.json" style="display:none"></div><div id="st-acc-list" style="margin-top:6px;max-height:90px;overflow:auto;background:#101d27aa;font:11px monospace;padding:5px">Vault locked — set a master passphrase first.</div><p id="st-acc-status" style="font-size:11px;color:#ffcd82;margin:4px 0 0">Accounts are stored AES-encrypted in this browser only. Captured only when you log in yourself.</p><div style="margin-top:8px"><label>Music <input id="st-music-url" type="text" placeholder="YouTube URL or ID" style="width:180px"></label> <button id="st-music-play">Play</button> <button id="st-music-stop">Stop</button></div><label style="display:block;margin-top:3px;font-size:11px;color:#b6c7cc">Volume <input id="st-music-vol" type="range" min="0" max="100" value="60" style="vertical-align:middle"> <span id="st-music-vol-val">60%</span></label></div><p style="font-size:11px;color:#bfd0d8;margin-top:6px">ESP draws in the world overlay (needs a round). Zoom is CSS-based; recalibrate teleport after zooming. Hide also masks their skin as a white circle.</p></div><div class="st-utility" data-page="rooms" hidden><b>ROOMS, CHAT &amp; STATS</b><div><button id="st-watch">Room watcher: off</button><button id="st-rejoin">Rejoin room</button><button id="st-autovote">Auto-vote: off</button><button id="st-hidefull">Hide full rooms: off</button><button id="st-hidegmm">Hide GMM rooms: off</button><button id="st-modtop">Modded on top: off</button><button id="st-chattime">Chat timestamps: off</button><button id="st-antispam">Anti-spam: off</button><button id="st-clearchat">Clear chat</button><button id="st-typing">Typing indicator: off</button><button id="st-typing-display">Typing display: off</button><button id="st-autorejoin">Auto rejoin: off</button><button id="st-xp-farm">XP farmer: off</button><label style="font-size:11px;color:#b6c7cc">every <input id="st-xp-interval" type="number" min="1" max="60" value="2" style="width:45px"> s</label><span id="st-xp-count" style="font-size:11px;color:#b6c7cc">0 req</span><button id="st-export">Export settings</button><button id="st-import">Import settings</button><button id="st-export-dl">Download</button><button id="st-import-btn">Load file</button><input id="st-import-file" type="file" accept="application/json,.json" style="display:none"></div><p style="margin:8px 0 4px;font-size:11px;color:#b6c7cc">Mute list (comma-separated names, messages hidden locally)</p><input id="st-mute-list" type="text" placeholder="player1, player2" style="width:95%"><p style="margin:8px 0 4px;font-size:11px;color:#b6c7cc">Map history</p><pre id="st-maphistory" style="max-height:70px;overflow:auto;background:#101d27aa;font:11px monospace;padding:5px">No maps yet</pre><p style="margin:8px 0 4px;font-size:11px;color:#b6c7cc">Session</p><pre id="st-session" style="max-height:70px;overflow:auto;background:#101d27aa;font:11px monospace;padding:5px">—</pre></div><div class="st-foot"><span>Experimental · v3.5</span><span id="st-global-status">HOST MODE</span></div></div>`;
    // Reuse every existing control so its event handlers and state stay intact.
    function buildPage(name, html, ids) {
      const page = box.querySelector('[data-page="' + name + '"]');
      const nodes = {};
      ids.forEach(id => { nodes[id] = page.querySelector('#' + id); });
      page.innerHTML = html;
      ids.forEach(id => { page.querySelector('[data-place="' + id + '"]').replaceWith(nodes[id]); });
    }
    const place = id => '<span data-place="' + id + '"></span>';
    const heading = (category, title, description) => '<div class="ui-header"><div class="ui-eyebrow">' + category + '</div><div class="ui-title">' + title + '</div><p class="ui-desc">' + description + '</p></div>';
    const card = (title, content, extra = '') => '<section class="ui-card"><div class="ui-cardhead"><strong>' + title + '</strong><span>' + extra + '</span></div>' + content + '</section>';
    const row = content => '<div class="ui-row">' + content + '</div>';
    const p = place;
    buildPage('teleport', '<div class="st-main">' + heading('Movement / Host tool','Teleport','Calibrate first, then click where you want to go.') + card('Click teleport', row(p('st-cal') + p('st-tp') + p('st-pick') + p('st-grid')), 'EXPERIMENTAL') + '<div class="ui-grid" style="margin-top:10px">' + card('Checkpoint', row('<label class="ui-label">Slot ' + p('st-slot') + '</label>') + row(p('st-check-save') + p('st-check-go'))) + card('Coordinates', row('<label class="ui-label">X ' + p('st-x') + '</label><label class="ui-label">Y ' + p('st-y') + '</label>') + row(p('st-coord-go')) + p('st-tp-history')) + '</div>' + card('Nudge', row('<label class="ui-label">Distance ' + p('st-nudge-distance') + '</label>' + p('st-nudge-left') + p('st-nudge-right') + p('st-nudge-up') + p('st-nudge-down'))) + card('Status', p('st-status') + '<div style="height:8px"></div>' + p('st-debug')) + '</div>', ['st-cal','st-tp','st-grid','st-slot','st-check-save','st-check-go','st-x','st-y','st-coord-go','st-tp-history','st-pick','st-nudge-distance','st-nudge-left','st-nudge-right','st-nudge-up','st-nudge-down','st-status','st-debug']);
    buildPage('gameplay', heading('Tools / Private room','Gameplay','Choose the assists and room tools you want to use.') + card('Assists', '<div class="ui-modules">' + ['st-ai','st-bow','st-heavy','st-grapple','st-afk','st-trajectory'].map(p).join('') + '</div><p class="ui-note">Use with consent. Avoid running bots together. Heavy: Space · Grapple: hold G · Bow: hold Z.</p>','EXPERIMENTAL') + card('Movement', row('<label class="ui-label">X ' + p('st-launch-x') + '</label><label class="ui-label">Y ' + p('st-launch-y') + '</label>' + p('st-launch') + p('st-stop') + p('st-quick'))) + card('Bot tuning', row(p('st-heavy-mode') + p('st-bow-auto')) + row('<label class="ui-label">AFK every ' + p('st-afk-secs') + ' s</label>')) + card('Aim learning', row(p('st-aimlearn') + p('st-aimlearn-reset')) + p('st-aimlearn-stat') + '<p class="ui-note">Bow shots are scored after release and a per-distance aim bias corrects systematic error.</p>') + card('Physics playground', row(p('st-phys-freeze') + p('st-phys-burst') + p('st-phys-catapult') + p('st-phys-scatter')) + row('<label class="ui-label">Gravity ' + p('st-gravity') + '</label>' + p('st-gravity-custom') + p('st-gravity-set')) + p('st-gravity-status') + '<p class="ui-note ui-warning">Host-only; state actions restart the round for everyone. Gravity applies instantly when the engine hook is installed (see Diagnostics).</p>') + card('Custom game modes', row(p('st-mode-classic') + p('st-mode-zerog') + p('st-mode-moon') + p('st-mode-heavy') + p('st-mode-chaos') + p('st-mode-boost')) + p('st-mode-status') + '<p class="ui-note">Preset modes combine the gravity hook and physics actions. Chaos reshuffles gravity every 12 s; Boost bursts every 15 s. /mode &lt;name&gt; in chat.</p>') + card('Room', row(p('st-freejoin') + '<label class="ui-label">Search ' + p('st-room-search') + '</label>') + '<p class="ui-note ui-warning">Free-join is experimental; mixed-team games are skipped.</p><div style="height:9px"></div>' + p('st-activity')), ['st-ai','st-bow','st-heavy','st-grapple','st-afk','st-trajectory','st-launch-x','st-launch-y','st-launch','st-stop','st-quick','st-freejoin','st-room-search','st-activity','st-heavy-mode','st-bow-auto','st-afk-secs','st-aimlearn','st-aimlearn-reset','st-aimlearn-stat','st-phys-freeze','st-phys-burst','st-phys-catapult','st-phys-scatter','st-gravity','st-gravity-custom','st-gravity-set','st-gravity-status','st-mode-classic','st-mode-zerog','st-mode-moon','st-mode-heavy','st-mode-chaos','st-mode-boost','st-mode-status']);
    buildPage('chat', heading('Tools / Communication','Chat','Quick messages and notes, stored on this browser.') + card('Highlights', row(p('st-highlight'))) + card('Message shortcut', '<div class="ui-stack">' + p('st-macro') + row(p('st-save-macro') + p('st-insert-macro')) + '</div><p class="ui-note">Insert your saved message into chat; you decide when to send it.</p>') + card('Quick macros', p('st-macrobar') + '<p class="ui-note">F1-F6 insert, click empty slot to set, right-click to edit.</p>') + card('Quick chat wheel', row(p('st-wheel')) + p('st-wheelbar') + '<p class="ui-note">Hold Insert over the game to open the radial wheel; point and release to send. Click a slot to send now, right-click to edit.</p>') + card('AI assistant', row(p('st-chatgpt')) + '<div class="ui-stack">' + '<label class="ui-label">API key ' + p('st-chatgpt-key') + '</label>' + row('<label class="ui-label">Model ' + p('st-chatgpt-model') + '</label><label class="ui-label">Endpoint ' + p('st-chatgpt-endpoint') + '</label>') + row('<label class="ui-label">Trigger ' + p('st-chatgpt-trigger') + '</label>') + '</div><p class="ui-note ui-warning">Chat text and your key are sent to the API provider when triggered. Key stays in this browser.</p>') + card('Live translator', row(p('st-translate') + '<label class="ui-label">To ' + p('st-translate-lang') + '</label>') + p('st-translate-status') + '<p class="ui-note">Incoming messages get a translated line under them. Text is sent to Google Translate.</p>') + card('Private notes', '<div class="ui-stack">' + p('st-notes') + row(p('st-save-notes')) + '</div>'), ['st-highlight','st-macro','st-save-macro','st-insert-macro','st-notes','st-save-notes','st-macrobar','st-wheel','st-wheelbar','st-chatgpt','st-chatgpt-key','st-chatgpt-model','st-chatgpt-endpoint','st-chatgpt-trigger','st-translate','st-translate-lang','st-translate-status']);
    buildPage('display', heading('Settings / Interface','Display & controls','Make the game and menu comfortable to use.') + card('Game view', row(p('st-fullscreen') + p('st-chat') + p('st-chatpos'))) + card('Menu', row(p('st-rainbow') + p('st-reset-window')) + '<div style="height:12px"></div>' + row('<label class="ui-label">Menu key ' + p('st-hotkey') + '</label>') + '<p class="ui-note">Click the key field, then press a key.</p>'), ['st-fullscreen','st-chat','st-chatpos','st-rainbow','st-reset-window','st-hotkey']);
    buildPage('network', heading('Experiments / Private room','Network','Optional network tools. Addresses are sensitive.') + card('Ping delay', row('<label class="ui-label">Milliseconds ' + p('st-ping-ms') + '</label>' + p('st-ping-set')) + '<div style="height:10px"></div>' + p('st-ping-status') + '<p class="ui-note ui-warning">Delaying pings can disconnect you.</p>') + card('IP capture', row(p('st-ip-toggle') + p('st-ip-clear')) + '<p class="ui-note">Opt-in, stored in memory only. Clear when finished.</p><div style="height:9px"></div>' + p('st-ip-list')), ['st-ping-ms','st-ping-set','st-ping-status','st-ip-toggle','st-ip-clear','st-ip-list']);
    buildPage('diagnostics', heading('Tools / Troubleshooting','Diagnostics','Record button activity to help investigate problems.') + card('Button tracer', '<div class="st-tracehead ui-row"><b>BUTTON TRACER · OFF</b>' + p('st-debug-console') + p('st-record') + p('st-clear') + p('st-copy') + '</div><div style="height:10px"></div>' + p('st-trace-log') + '<p class="ui-note">Review the trace before sharing. Text inputs and network payloads are not recorded.</p>') + card('Patch report', p('st-patch-report') + '<p class="ui-note">Where the menu hooked into the game source. Share this if a bonk update breaks the menu.</p>', 'SOURCE MAP'), ['st-debug-console','st-record','st-clear','st-copy','st-trace-log','st-patch-report']);
    buildPage('visuals', heading('Overlay / Visuals','Visuals & HUD','ESP overlays, camera and capture tools.') + card('ESP overlays', row(p('st-esp-lines') + p('st-esp-rings') + p('st-esp-names') + p('st-hitbox') + p('st-vectors') + p('st-deathline') + p('st-arrowpath'))) + card('HUD & capture', row(p('st-hud') + p('st-fps') + p('st-screenshot')) + row('<label class="ui-label">Zoom ' + p('st-zoom') + ' ' + p('st-zoom-val') + '</label>' + p('st-zoom-reset')) + row('<label class="ui-label">Dimmer ' + p('st-dim') + ' ' + p('st-dim-val') + '</label>')) + card('Player filter', row('<label class="ui-label">Hide ' + p('st-hide-name') + '</label>' + p('st-hide-add') + p('st-hide-clear'))) + card('Name & style', row(p('st-namerainbow') + p('st-namecolor') + p('st-namecolor-set') + p('st-namecolor-reset')) + '<p class="ui-note">Experimental: broadcasts name-color style packets; visible only on game builds that honor them.</p>') + card('Account switcher', row(p('st-acc-capture') + p('st-acc-pass') + p('st-acc-unlock')) + row(p('st-acc-export') + p('st-acc-import') + p('st-acc-import-file')) + p('st-acc-list') + p('st-acc-status') + '<p class="ui-note">Captures your own logins on this browser and stores them AES-encrypted behind a master passphrase. Click an account to log in as it.</p>') + card('Music player', row('<label class="ui-label">URL ' + p('st-music-url') + '</label>' + p('st-music-play') + p('st-music-stop')) + row('<label class="ui-label">Volume ' + p('st-music-vol') + ' ' + p('st-music-vol-val') + '</label>')), ['st-esp-lines','st-esp-rings','st-esp-names','st-hitbox','st-vectors','st-deathline','st-arrowpath','st-hud','st-fps','st-screenshot','st-zoom','st-zoom-val','st-zoom-reset','st-dim','st-dim-val','st-hide-name','st-hide-add','st-hide-clear','st-namerainbow','st-namecolor','st-namecolor-set','st-namecolor-reset','st-acc-capture','st-acc-pass','st-acc-unlock','st-acc-export','st-acc-import','st-acc-import-file','st-acc-list','st-acc-status','st-music-url','st-music-play','st-music-stop','st-music-vol','st-music-vol-val']);
    buildPage('rooms', heading('Tools / Rooms','Rooms, chat & stats','Watchers, chat filters, and session info.') + card('Room tools', row(p('st-watch') + p('st-rejoin') + p('st-autovote') + p('st-autorejoin')) + row(p('st-hidefull') + p('st-hidegmm') + p('st-modtop'))) + card('XP farmer', row(p('st-xp-farm') + '<label class="ui-label">Interval ' + p('st-xp-interval') + '</label>' + p('st-xp-count')) + '<p class="ui-note">Sends the game\'s own XP-request packet (42[38]) on an interval while you are in a room and logged in. The server decides what it grants; it can rate-limit or ignore repeats.</p>') + card('Chat filters', row(p('st-chattime') + p('st-antispam') + p('st-typing') + p('st-typing-display') + p('st-clearchat')) + '<div style="height:9px"></div>' + '<label class="ui-label">Mute list ' + p('st-mute-list') + '</label>') + card('History & session', p('st-maphistory') + '<div style="height:8px"></div>' + p('st-session')) + card('Settings', row(p('st-export') + p('st-import') + p('st-export-dl') + p('st-import-btn')) + p('st-import-file') + '<p class="ui-note">Export/Download save every toggle as JSON; Import/Load file restores it.</p>'), ['st-watch','st-rejoin','st-autovote','st-hidefull','st-hidegmm','st-modtop','st-chattime','st-antispam','st-typing','st-typing-display','st-autorejoin','st-xp-farm','st-xp-interval','st-xp-count','st-clearchat','st-mute-list','st-maphistory','st-session','st-export','st-import','st-export-dl','st-import-btn','st-import-file']);
    box.querySelector('#st-notes').style.cssText = 'width:100%;height:88px';
    box.querySelector('#st-macro').style.cssText = 'width:100%';
    box.querySelector('#st-trace-log').style.cssText = 'width:100%;height:130px';
    box.querySelector('#st-ping-ms').style.width = '90px';
    box.querySelector('#st-hotkey').style.width = '100px';
    document.body.appendChild(box); label = box.querySelector('#st-status'); globalLabel = box.querySelector('#st-global-status'); update();
    const switchIds = ["st-ai", "st-bow", "st-heavy", "st-grapple", "st-afk", "st-trajectory", "st-freejoin", "st-highlight", "st-ip-toggle", "st-grid", "st-debug-console", "st-esp-lines", "st-esp-rings", "st-esp-names", "st-hitbox", "st-vectors", "st-deathline", "st-arrowpath", "st-hud", "st-fps", "st-watch", "st-autovote", "st-hidefull", "st-hidegmm", "st-modtop", "st-chattime", "st-antispam", "st-typing", "st-bow-auto", "st-aimlearn", "st-wheel", "st-namerainbow", "st-chatgpt", "st-translate", "st-typing-display", "st-autorejoin", "st-acc-capture"];
    switchIds.forEach(id => {
      const button = box.querySelector("#" + id);
      const sync = () => { button.dataset.switch = /:\s*on\s*$/i.test(button.textContent) ? "on" : "off"; };
      sync();
      new MutationObserver(sync).observe(button, {childList:true, characterData:true, subtree:true});
    });
    const tabs=[...box.querySelectorAll('[data-nav]')], pages=[...box.querySelectorAll('[data-page]')];
    // Tabs behave like a real tablist: click or Left/Right/Home/End to move.
    const activateTab = tab => {
      tabs.forEach(t => { const on = t === tab; t.classList.toggle('active', on); t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1; });
      pages.forEach(page => { page.hidden = page.dataset.page !== tab.dataset.nav; });
      try { localStorage.setItem('stTab', tab.dataset.nav || ''); } catch (e) {}
    };
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', tab.classList.contains('active') ? 'true' : 'false');
      tab.tabIndex = tab.classList.contains('active') ? 0 : -1;
      tab.addEventListener('click', () => activateTab(tab));
      tab.addEventListener('keydown', e => {
        let j = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % tabs.length;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') j = 0;
        else if (e.key === 'End') j = tabs.length - 1;
        if (j !== null) { e.preventDefault(); activateTab(tabs[j]); tabs[j].focus(); }
      });
    });
    try { const lastTab = localStorage.getItem('stTab'); if (lastTab) { const t = tabs.find(x => x.dataset.nav === lastTab); if (t) activateTab(t); } } catch (e) {}
    const toggle = box.querySelector('#st-toggle'), content = box.querySelector('.st-content');
    let expandedSize = null;
    toggle.onclick = () => {
      const hidden = content.hidden = !content.hidden;
      toggle.textContent = hidden ? '+' : '−'; toggle.title = hidden ? 'Expand menu' : 'Collapse menu'; toggle.setAttribute('aria-label', toggle.title);
      if (hidden) { expandedSize = {width:box.style.width, height:box.style.height}; box.style.width='210px'; box.style.height='76px'; box.style.resize='none'; }
      else { box.style.width=expandedSize?.width || '720px'; box.style.height=expandedSize?.height || ''; box.style.resize='both'; }
    };
    const fullscreen = box.querySelector('#st-fullscreen');
    fullscreen.onclick = async () => {
      try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
      catch (_) { mod.status='Fullscreen is unavailable in this frame or browser.'; update(); }
    };
    document.addEventListener('fullscreenchange', () => fullscreen.textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen');
    const chatButton = box.querySelector('#st-chat'), chatPosition = box.querySelector('#st-chatpos');

    let chatHidden = false, chatAtTop = false;
    chatButton.onclick = () => { const el=document.getElementById('ingamechatbox'); if (!el) { mod.status='In-game chat not found.'; update(); return; } chatHidden=!chatHidden; el.style.visibility=chatHidden?'hidden':''; chatButton.textContent=chatHidden?'Show chat':'Hide chat'; };
    chatPosition.onclick = () => { const el=document.getElementById('ingamechatbox'); if (!el) { mod.status='In-game chat not found.'; update(); return; } chatAtTop=!chatAtTop; el.style.top=chatAtTop?'50px':''; el.style.bottom=chatAtTop?'auto':''; mod.status=chatAtTop?'Chat moved to top locally.':'Chat position restored.'; update(); };
    const rainbow = box.querySelector('#st-rainbow'); let rainbowOn=false;
    rainbow.onclick = () => { rainbowOn=!rainbowOn; box.style.border=rainbowOn?'2px solid #a9c7ff':'1px solid #ffffff16'; rainbow.textContent=rainbowOn?'Accent: cyan':'Accent: default'; };
    const keyInput=box.querySelector('#st-hotkey'); let menuKey='Delete'; try { menuKey = localStorage.getItem('bonkMenuHotkey') || 'Delete'; } catch (e) {} keyInput.value=menuKey;
    keyInput.addEventListener('keydown', e => { e.preventDefault(); e.stopPropagation(); if (['Shift','Control','Alt','Meta'].includes(e.key)) return; menuKey=e.key; keyInput.value=menuKey; try { localStorage.setItem('bonkMenuHotkey',menuKey); } catch (e) {} keyInput.blur(); });
    window.addEventListener('keydown', e => { if (e.repeat || e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable=true]')) return; if (e.key===menuKey) { e.preventDefault(); toggle.click(); } }, true);
    box.querySelector('#st-reset-window').onclick = () => { box.style.left=''; box.style.top=''; box.style.right='20px'; box.style.bottom=''; box.style.width='720px'; box.style.height=''; mod.status='Window position reset.'; update(); };
    // Drag by the header; keep the header reachable inside the game frame.
    const header = box.querySelector('.st-header');
    header.style.cursor = 'grab'; header.style.userSelect = 'none'; header.style.touchAction = 'none';
    let drag = null;
    header.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const r = box.getBoundingClientRect();
      drag = {id:e.pointerId, dx:e.clientX-r.left, dy:e.clientY-r.top};
      box.style.left = r.left + 'px'; box.style.top = r.top + 'px'; box.style.right = 'auto';
      try { header.setPointerCapture(e.pointerId); } catch (_) {}
    });
    window.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id) return;
      box.style.left = Math.max(0, Math.min(window.innerWidth - 120, e.clientX - drag.dx)) + 'px';
      box.style.top = Math.max(0, Math.min(window.innerHeight - 40, e.clientY - drag.dy)) + 'px';
    });
    window.addEventListener('pointerup', e => { if (drag && e.pointerId === drag.id) drag = null; });
    window.addEventListener('pointercancel', () => { drag = null; });
    // ---- checkpoints / coordinates / nudge: queue a state edit for onStep ----
    const queueTeleport = (x, y, vx, vy) => {
      if (!mod.state || performance.now() - mod.state.at > 3000) { mod.status='No live disc to move.'; update(); return false; }
      if (mod.myId !== mod.hostId || mod.hostId === null) { mod.status='Only the host can teleport.'; update(); return false; }
      mod.pending = {x, y, vx, vy, id: mod.myId};
      mod.status='Queued; waiting for next physics step…';
      pushTpHistory(x, y);
      update();
      return true;
    };
    function pushTpHistory(x, y) {
      mod.tpHistory = mod.tpHistory || [];
      mod.tpHistory.unshift({ x, y });
      if (mod.tpHistory.length > 5) mod.tpHistory.pop();
      renderTpHistory();
    }
    function renderTpHistory() {
      const el = box.querySelector('#st-tp-history');
      if (!el) return;
      el.innerHTML = '';
      for (const h of (mod.tpHistory || [])) {
        const b = document.createElement('button');
        b.textContent = Math.round(h.x) + ', ' + Math.round(h.y);
        b.style.cssText = 'margin:2px 4px 0 0;font-size:10px;padding:1px 6px';
        b.onclick = () => { box.querySelector('#st-x').value = Math.round(h.x); box.querySelector('#st-y').value = Math.round(h.y); mod.status = 'Coordinates loaded — press Go.'; update(); };
        el.appendChild(b);
      }
    }
    box.querySelector('#st-check-save').onclick = () => {
      if (!mod.state) { mod.status='No live disc to save.'; update(); return; }
      const slot = box.querySelector('#st-slot').value;
      mod.checkpoints[slot] = {x: mod.state.x, y: mod.state.y};
      mod.status='Checkpoint ' + slot + ' saved at ' + mod.state.x.toFixed(1) + ', ' + mod.state.y.toFixed(1) + '.'; update();
    };
    box.querySelector('#st-check-go').onclick = () => {
      const slot = box.querySelector('#st-slot').value;
      const cp = mod.checkpoints[slot];
      if (!cp) { mod.status='Checkpoint ' + slot + ' is empty.'; update(); return; }
      queueTeleport(cp.x, cp.y);
    };
    box.querySelector('#st-coord-go').onclick = () => {
      const x = Number(box.querySelector('#st-x').value), y = Number(box.querySelector('#st-y').value);
      if (!Number.isFinite(x) || !Number.isFinite(y)) { mod.status='Enter numeric X and Y.'; update(); return; }
      queueTeleport(x, y);
    };
    const nudge = (dx, dy) => {
      if (!mod.state) { mod.status='No live disc to nudge.'; update(); return; }
      const d = Number(box.querySelector('#st-nudge-distance').value) || 1;
      queueTeleport(mod.state.x + dx * d, mod.state.y + dy * d);
    };
    box.querySelector('#st-nudge-left').onclick = () => nudge(-1, 0);
    box.querySelector('#st-nudge-right').onclick = () => nudge(1, 0);
    box.querySelector('#st-nudge-up').onclick = () => nudge(0, -1);
    box.querySelector('#st-nudge-down').onclick = () => nudge(0, 1);
    // ---- launch with velocity / brake to a stop / quick start ----
    box.querySelector('#st-launch').onclick = () => {
      if (!mod.state) { mod.status='No live disc to launch.'; update(); return; }
      const vx = Number(box.querySelector('#st-launch-x').value) || 0;
      const vy = Number(box.querySelector('#st-launch-y').value) || 0;
      queueTeleport(mod.state.x, mod.state.y, vx, vy);
    };
    let braking = false;
    const brakeHeld = [];
    const brakeRelease = () => { while (brakeHeld.length) { const k = brakeHeld.pop(); emitKey(false, k[0], k[1], k[2]); } };
    box.querySelector('#st-stop').onclick = () => {
      braking = !braking;
      if (!braking) brakeRelease();
      mod.status = braking ? 'Braking until velocity reaches zero…' : 'Braking stopped.';
      update();
    };
    setInterval(() => {
      if (!braking) return;
      const s = mod.state;
      if (!s || performance.now() - s.at > 3000) { braking = false; brakeRelease(); return; }
      const speed = Math.hypot(s.xv || 0, s.yv || 0);
      if (speed < 0.4) { braking = false; brakeRelease(); mod.status='Stopped.'; update(); return; }
      // Hold the opposing keys DOWN (bonk movement scales with hold time) and
      // release them in one clean keyup when velocity reaches zero — no pulses.
      const want = [];
      if (Math.abs(s.xv || 0) > 0.4) { const l = (s.xv || 0) > 0; want.push([l ? 'ArrowLeft' : 'ArrowRight', l ? 37 : 39]); }
      if (Math.abs(s.yv || 0) > 0.4) { const u = (s.yv || 0) > 0; want.push([u ? 'ArrowUp' : 'ArrowDown', u ? 38 : 40]); }
      for (let i = brakeHeld.length - 1; i >= 0; i--) {
        if (!want.some(w => w[0] === brakeHeld[i][1])) { const k = brakeHeld.splice(i, 1)[0]; emitKey(false, k[0], k[1], k[2]); }
      }
      for (const w of want) {
        if (!brakeHeld.some(k => k[1] === w[0])) { emitKey(true, w[0], w[0], w[1]); brakeHeld.push([w[0], w[0], w[1]]); }
      }
    }, 100);
    let quickOn = false;
    box.querySelector('#st-quick').onclick = e => {
      quickOn = !quickOn;
      e.currentTarget.textContent = 'Quick start: ' + (quickOn ? 'on' : 'off');
      mod.status = quickOn ? 'Countdown will be skipped when it appears.' : 'Quick start off.';
      update();
    };
    setInterval(() => { const cd = document.getElementById('ingamecountdown'); if (cd && quickOn) { try { if (getComputedStyle(cd).display !== 'none') { cd.textContent=''; cd.style.display='none'; } } catch (_) {} } }, 300);
    // Coordinate grid overlay (screen-space, driven by the two-point calibration).
    let gridOn=false;
    const grid=document.createElement('canvas');
    Object.assign(grid.style,{position:'fixed',inset:'0',width:'100%',height:'100%',pointerEvents:'none',zIndex:'2147483646',display:'none'}); document.body.appendChild(grid);
    const gridButton=box.querySelector('#st-grid');
    gridButton.onclick=()=>{ if(!gridOn && mod.samples.length!==2){mod.status='Calibrate before showing the coordinate grid.';update();return;} gridOn=!gridOn;grid.style.display=gridOn?'block':'none';gridButton.textContent='Coordinate grid: '+(gridOn?'on':'off'); };
    setInterval(()=>{ if(!gridOn || mod.samples.length!==2)return;
      const [a,b]=mod.samples, sx=(b.px-a.px)/(b.x-a.x), sy=(b.py-a.py)/(b.y-a.y);
      if(!Number.isFinite(sx)||!Number.isFinite(sy)||Math.abs(sx)<2||Math.abs(sy)<2)return;
      const w=window.innerWidth,h=window.innerHeight,dpr=window.devicePixelRatio||1;
      if(grid.width!==Math.round(w*dpr)||grid.height!==Math.round(h*dpr)){grid.width=Math.round(w*dpr);grid.height=Math.round(h*dpr);}
      const c=grid.getContext('2d'); if(!c)return; c.setTransform(dpr,0,0,dpr,0,0); c.clearRect(0,0,w,h); c.font='10px sans-serif'; c.fillStyle='#8ceeff'; c.strokeStyle='#8ceeff55'; c.lineWidth=1;
      let step=1; while(Math.min(Math.abs(sx*step),Math.abs(sy*step))<65)step*=2;
      const x0=a.px-a.x*sx,y0=a.py-a.y*sy;
      const dx=Math.abs(sx*step),dy=Math.abs(sy*step);
      for(let x=((x0%dx)+dx)%dx;x<w;x+=dx){c.beginPath();c.moveTo(x,0);c.lineTo(x,h);c.stroke();c.fillText(((x-x0)/sx).toFixed(1),x+3,12);}
      for(let y=((y0%dy)+dy)%dy;y<h;y+=dy){c.beginPath();c.moveTo(0,y);c.lineTo(w,y);c.stroke();c.fillText(((y-y0)/sy).toFixed(1),3,y-3);}
    },500);
    // Trajectory overlay v2: bounce-exact flight — point-mass integration with
    // the room's gravity (350 px/s² default), reflecting off platform rects and
    // mapped through gameWorld.worldTransform, so no calibration is required.
    // Behaviour follows TritonZ's Arrow Trajectory; this code is written fresh
    // (that script carries no license, so nothing was copied from it).
    let trajectoryOn=false, projected=null;
    window.__stTraj = { setProjected: function (p) { projected = p; }, isOn: function () { return !!trajectoryOn; }, hasData: function () { return !!projected; } };
    const traj=document.createElement('canvas'); traj.id='st-trajcanvas'; Object.assign(traj.style,{position:'fixed',inset:'0',width:'100%',height:'100%',pointerEvents:'none',zIndex:'2147483646',display:'none'});document.body.appendChild(traj);
    mod.captureTrajectory=(state,disc)=>{
      if(!trajectoryOn || !disc || ![disc.x,disc.y,disc.xv,disc.yv].every(Number.isFinite)) return;
      projected={x:disc.x,y:disc.y,xv:disc.xv,yv:disc.yv};
    };
    box.querySelector('#st-trajectory').onclick=e=>{
      trajectoryOn=!trajectoryOn; projected=null;
      traj.style.display=trajectoryOn?'block':'none';
      e.currentTarget.textContent='Trajectory: '+(trajectoryOn?'on':'off');
      mod.status = trajectoryOn ? 'Trajectory on — bounce-exact preview (5 s, max 8 bounces).' : 'Trajectory off.';
      update();
    };
    setInterval(()=>{
      if(!trajectoryOn||!projected) return;
      try{
        const br=window.__stBridge; if(!br) return;
        const gw=br.getGameWorld()||(window.__stTraj&&window.__stTraj.__gw); const g=gw&&gw.worldTransform; if(!g) return;
        const w2s=(x,y)=>({x:g.a*x+g.c*y+g.tx, y:g.b*x+g.d*y+g.ty});
        let plats=[];
        try{ plats=(br.getPlatforms&&br.getPlatforms())||[]; }catch(_){}
        const G=350*Math.abs(g.a||1), DT=1/30, MAXT=150, MAXB=8;
        const sp=w2s(projected.x,projected.y);
        let x=sp.x, y=sp.y;
        let xv=(projected.xv*g.a+projected.yv*g.c), yv=(projected.xv*g.b+projected.yv*g.d);
        const rects=[];
        for(const r of plats){
          try{
            const a=w2s(r.x0,r.y0), b=w2s(r.x1,r.y1);
            const x0=Math.min(a.x,b.x), x1=Math.max(a.x,b.x);
            const y0=Math.min(a.y,b.y), y1=Math.max(a.y,b.y);
            if(!(x1>x0&&y1>y0)) continue;
            rects.push({x0,x1,y0,y1,re:(typeof r.re==='number'&&r.re>0?r.re:0.75),deadly:!!r.deadly});
          }catch(_){}
        }
        let bounces=0, dead=false;
        const pts=[[x,y]];
        for(let i=0;i<MAXT;i++){
          const px=x, py=y;
          y+=yv*DT; x+=xv*DT; yv+=G*DT;
          for(const r of rects){
            if(!(x>r.x0&&x<r.x1&&y>r.y0&&y<r.y1)) continue;
            if(r.deadly){ dead=true; break; }
            if(py<=r.y0&&yv>0){ y=r.y0; yv=-Math.abs(yv)*r.re; bounces++; }
            else if(py>=r.y1&&yv<0){ y=r.y1; yv=Math.abs(yv)*r.re; bounces++; }
            else if(px<=r.x0){ x=r.x0; xv=-Math.abs(xv)*r.re; bounces++; }
            else if(px>=r.x1){ x=r.x1; xv=Math.abs(xv)*r.re; bounces++; }
            else { y=r.y0; yv=-Math.abs(yv)*r.re; bounces++; }
          }
          if(dead||bounces>=MAXB) break;
          if(Math.abs(x)>20000||Math.abs(y)>20000) break;
          pts.push([x,y]);
        }
        const dpr=window.devicePixelRatio||1;
        const cw=traj.clientWidth||window.innerWidth, ch=traj.clientHeight||window.innerHeight;
        if(traj.width!==Math.round(cw*dpr)||traj.height!==Math.round(ch*dpr)){ traj.width=Math.round(cw*dpr); traj.height=Math.round(ch*dpr); }
        const ctx=traj.getContext&&traj.getContext('2d'); if(!ctx) return;
        ctx.setTransform(dpr,0,0,dpr,0,0);
        ctx.clearRect(0,0,cw,ch); if(pts.length<2) return;
        ctx.strokeStyle=dead?'#ff9a3c':'#ff5f5f'; ctx.lineWidth=3; ctx.setLineDash([8,6]);
        ctx.beginPath();
        for(let i=0;i<pts.length;i++){ const q=pts[i]; i?ctx.lineTo(q[0],q[1]):ctx.moveTo(q[0],q[1]); }
        ctx.stroke(); ctx.setLineDash([]);
        const last=pts[pts.length-1];
        ctx.fillStyle='#ffdede'; ctx.font='11px sans-serif';
        ctx.fillText((bounces?bounces+' bounce'+(bounces>1?'s':'')+' · ':'')+(dead?'deathline':'5 s path'), last[0]+6, last[1]-6);
      }catch(_){}
    },100);
    // Network controls: defaults off. Ping delay changes the apparent measurement,
    // not real latency; pending responses are flushed when disabled.
    const pingInput=box.querySelector('#st-ping-ms'), pingStatus=box.querySelector('#st-ping-status');
    box.querySelector('#st-ping-set').onclick=()=>{
      const raw=pingInput.value, delay=Number(raw);
      if(!raw.trim() || !Number.isInteger(delay) || delay<0 || delay>2000){pingStatus.textContent='Enter 0–2000 ms.';return;}
      mod.network.pingDelay=delay;
      if(delay===0) for(const entry of [...mod.network.pending]) { clearTimeout(entry.timer);mod.network.pending.delete(entry);if(entry.ws.readyState===1)try{originalSend.call(entry.ws,entry.data);}catch(_){} }
      pingStatus.textContent=delay?'Ping response delay: '+delay+' ms (experimental)':'Ping delay: off';
    };
    const ipList=box.querySelector('#st-ip-list'),ipButton=box.querySelector('#st-ip-toggle');
    mod.network.refresh=()=>{ipList.textContent=mod.network.addresses.size?[...mod.network.addresses].join('\n'):(mod.network.ipEnabled?'No addresses observed':'Not capturing');};
    ipButton.onclick=()=>{ if(!icePrototype){mod.status='WebRTC is not available.';update();return;}
      mod.network.ipEnabled=!mod.network.ipEnabled;ipButton.textContent='IP capture: '+(mod.network.ipEnabled?'on':'off');mod.network.refresh();};
    box.querySelector('#st-ip-clear').onclick=()=>{mod.network.addresses.clear();mod.network.refresh();};
    // Slot/team tracking is local; the game does the actual join stuff.
    const freeJoin = mod.freeJoin;
    const freeButton = box.querySelector("#st-freejoin");
    freeJoin.refresh = function() { freeButton.textContent = "Free-join: " + (freeJoin.enabled ? "on" : "off"); };
    freeJoin.onPacket = function(packet,socket) {
        if (!Array.isArray(packet)) return;
        if (packet[0] === 3 && Array.isArray(packet[3])) {
            freeJoin.enabled = false;
            freeJoin.roster = packet[3].map(p => p ? {team:Number(p.team) || 0} : null);
            if (freeJoin.refresh) freeJoin.refresh(); return;
        }
        if (socket !== mod.currentSocket) return;
        if (packet[0] === 5 && Number.isInteger(packet[1])) { freeJoin.roster[packet[1]] = null; if (mod.bots.hist) delete mod.bots.hist['p' + packet[1]]; return; }
        if (packet[0] === 18 && Number.isInteger(packet[1]) && freeJoin.roster[packet[1]]) { freeJoin.roster[packet[1]].team = Number(packet[2]) || 0; return; }
        if (packet[0] !== 4 || !Number.isInteger(packet[1]) || packet[1] < 0 || packet[1] > 255) return;
        let id = packet[1];
        freeJoin.roster[id] = {team:Number(packet[6]) || 0};
        if (!freeJoin.enabled) return;
        setTimeout(function() {
            if (!freeJoin.enabled || socket !== mod.currentSocket || mod.hostId === null || mod.myId !== mod.hostId || !freeJoin.roster[id]) return;
            if (!mod.state || performance.now() - mod.state.at > 1500) { mod.status = "Free-join skipped: no active game state."; update(); return; }
            if (!mod.freeJoin.core || typeof freeJoin.core.hostHandlePlayerJoined !== "function") { mod.status = "Free-join skipped: game join handler unavailable."; update(); return; }
            let teams = freeJoin.roster.filter((p,i) => i !== id && p && p.team > 1).map(p => p.team);
            if (teams.length && teams.some(t => t !== teams[0])) { mod.status = "Free-join skipped: choose a team manually."; update(); return; }
            let team = teams.length ? teams[0] : 1;
            try {
                freeJoin.core.hostHandlePlayerJoined(id,freeJoin.roster.filter(Boolean).length,team);
                mod.status = "Free-join requested for player slot " + id + "; check both screens.";
                mod.log("standalone free-join requested",{slot:id,team:team});
            } catch (error) { mod.status = "Free-join handler failed; see console."; console.error("[Bonk menu] free-join failed",error); }
            update();
        },250);
    };
    freeButton.onclick = function() {
        if (mod.hostId === null || mod.myId !== mod.hostId) { mod.status = "Only the host can toggle free-join."; update(); return; }
        if (!freeJoin.hook || !freeJoin.core || typeof freeJoin.core.hostHandlePlayerJoined !== "function") { mod.status = "Join handler unavailable; start a round and check diagnostics."; update(); return; }
        freeJoin.enabled = !freeJoin.enabled; freeJoin.refresh();
        mod.status = "Standalone free-join " + (freeJoin.enabled ? "on" : "off") + "."; update();
    };
    let aiEnabled = false;
    box.querySelector("#st-ai").onclick = function() {
        if (!window.__bonkMenuAi || typeof window.__bonkMenuAi.run !== "function") {
            mod.status = "Autonomous bot failed to load."; update(); return;
        }
        // The bot can also be toggled from chat (/bot on|off) — resync first.
        if (typeof window.__bonkMenuAi.state === "function") aiEnabled = !!window.__bonkMenuAi.state();
        aiEnabled = !aiEnabled;
        window.__bonkMenuAi.run(aiEnabled ? "/bot on" : "/bot off");
        this.textContent = "Autonomous bot: " + (aiEnabled ? "on" : "off");
        mod.status = aiEnabled ? "Autonomous bot enabled." : "Autonomous bot stopped."; update();
    };
    // Experimental local input assistance; do not activate while typing.
    const bots = mod.bots;
    function emitKey(down, key, code, keyCode) {
      document.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', {bubbles:true, cancelable:true, key, code, keyCode, which:keyCode}));
    }
    function setBotKey(name, down, key, code, keyCode) {
      if (bots[name] === down) return; bots[name]=down; emitKey(down,key,code,keyCode);
    }
    window.addEventListener('keydown', e => {
      if (!e.isTrusted || e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable=true]')) return;
      if(e.code==='KeyG') bots.gHeld=true;
      if(e.code==='Space') bots.manualHeavy=true;
    }, true);
    window.addEventListener('keyup', e => { if (!e.isTrusted) return; if(e.code==='KeyG') { bots.gHeld=false; setBotKey('grappleHeld',false,'z','KeyZ',90); } if(e.code==='Space') { bots.manualHeavy=false; bots.heavyHeld=false; } }, true);
    function releaseBots() { if(!bots.manualHeavy) setBotKey('heavyHeld',false,' ','Space',32); setBotKey('grappleHeld',false,'z','KeyZ',90); }
    mod.releaseBots = releaseBots;
    mod.releaseBots = releaseBots;
    window.addEventListener('blur', () => { bots.gHeld=false; bots.manualHeavy=false; releaseBots(); });
    setInterval(() => { if (bots.lastTick && performance.now()-bots.lastTick > 1500) { bots.gHeld=false; releaseBots(); bots.lastTick=0; } }, 500);
    // Heavy/grapple with collision prediction (inertial + acceleration lookahead,
    // motion-history style adapted from Bonk Cheat Client). heavyMode:
    // 'collision' (default) predicts imminent contact; 'proximity' is the old
    // radius check. Grapple retracts the moment a hit becomes likely.
    mod.runBots = (state, me) => {
      bots.lastTick = performance.now();
      if (!bots.heavy && !bots.grapple) return;
      if (document.activeElement && document.activeElement.matches('input,textarea,select,[contenteditable=true]')) { bots.gHeld=false; releaseBots(); return; }
      if (!me || !Number.isFinite(me.x) || !Number.isFinite(me.y)) { bots.gHeld=false; releaseBots(); return; }
      let nearby = false;
      const mode = bots.heavyMode || 'collision';
      if (mode === 'proximity') {
        for (let i=0; i<state.discs.length; i++) { const other=state.discs[i]; if (i===mod.myId || !other || !Number.isFinite(other.x) || !Number.isFinite(other.y)) continue;
          if (Math.hypot(me.x-other.x,me.y-other.y)<2) {nearby=true; break;} }
      } else {
        const TPS = 30, R = 2.0;
        const hist = bots.hist || (bots.hist = {});
        const prevMe = hist.me || (hist.me = {x:me.x, y:me.y, xv:me.xv||0, yv:me.yv||0});
        const mdvx = (me.xv||0) - prevMe.xv, mdvy = (me.yv||0) - prevMe.yv;
        for (let i=0; i<state.discs.length; i++) {
          const o = state.discs[i];
          if (i===mod.myId || !o || !Number.isFinite(o.x) || !Number.isFinite(o.y)) continue;
          const key = 'p'+i;
          const prev = hist[key] || (hist[key] = {x:o.x, y:o.y, xv:o.xv||0, yv:o.yv||0});
          const odvx = (o.xv||0) - prev.xv, odvy = (o.yv||0) - prev.yv;
          if (Math.hypot(me.x-o.x, me.y-o.y) <= R) nearby = true;
          else {
            const inX = me.x + (me.xv||0)/TPS, inY = me.y + (me.yv||0)/TPS;
            const enX = o.x + (o.xv||0)/TPS, enY = o.y + (o.yv||0)/TPS;
            const acX = me.x + ((me.xv||0)+mdvx)/TPS, acY = me.y + ((me.yv||0)+mdvy)/TPS;
            const eacX = o.x + ((o.xv||0)+odvx)/TPS, eacY = o.y + ((o.yv||0)+odvy)/TPS;
            if (Math.hypot(inX-enX, inY-enY) <= R || Math.hypot(acX-eacX, acY-eacY) <= R) nearby = true;
          }
          prev.x=o.x; prev.y=o.y; prev.xv=o.xv||0; prev.yv=o.yv||0;
        }
        prevMe.x=me.x; prevMe.y=me.y; prevMe.xv=me.xv||0; prevMe.yv=me.yv||0;
      }
      if (bots.heavy && !bots.manualHeavy) {
        if (mode === 'tap') {
          // Contact-tap: hold Space for a short pulse on the first tick that
          // predicts contact, then release — chains heavy hits per contact.
          const now = performance.now();
          if (nearby && !bots.tapAt && now - (bots.tapEndsAt || 0) > 250) {
            bots.tapAt = now;
            setBotKey('heavyHeld', true, ' ', 'Space', 32);
          } else if (bots.tapAt && now - bots.tapAt > 160) {
            bots.tapAt = 0; bots.tapEndsAt = now;
            setBotKey('heavyHeld', false, ' ', 'Space', 32);
          }
        } else setBotKey('heavyHeld',nearby,' ','Space',32);
      }
      if (bots.grapple) setBotKey('grappleHeld',bots.gHeld && !nearby,'z','KeyZ',90);
    };
    box.querySelector('#st-heavy').onclick = e => { bots.heavy=!bots.heavy; if (!bots.heavy && !bots.manualHeavy) setBotKey('heavyHeld',false,' ','Space',32); e.currentTarget.textContent='Auto-heavy: '+(bots.heavy?'on':'off'); };
    box.querySelector('#st-grapple').onclick = e => { bots.grapple=!bots.grapple; if (!bots.grapple) setBotKey('grappleHeld',false,'z','KeyZ',90); e.currentTarget.textContent='Auto-grapple: '+(bots.grapple?'on':'off'); };
    // Anti-AFK v2: random key, randomized interval, micro mouse jiggle.
    let antiAfk=false;
    box.querySelector('#st-afk').onclick=e=>{antiAfk=!antiAfk;e.currentTarget.textContent='Anti-AFK pulse: '+(antiAfk?'on':'off');scheduleAfk();};
    let afkTimer=0;
    function scheduleAfk(){ clearTimeout(afkTimer); if(!antiAfk) return; const base=(mod.afkSecs||60)*1000; afkTimer=setTimeout(()=>{ afkPulse(); scheduleAfk(); }, Math.round(base*(0.7+Math.random()*0.6))); }
    function afkPulse(){
      if(!antiAfk || document.hidden || !mod.state || performance.now()-mod.state.at>1500) return;
      if(document.activeElement && document.activeElement.matches('input,textarea,select,[contenteditable=true]')) return;
      const keys=[['ArrowLeft','ArrowLeft',37],['ArrowRight','ArrowRight',39],['ArrowUp','ArrowUp',38],['ArrowDown','ArrowDown',40]];
      const k=keys[Math.floor(Math.random()*keys.length)];
      emitKey(true,k[0],k[1],k[2]);
      setTimeout(()=>emitKey(false,k[0],k[1],k[2]), 50+Math.floor(Math.random()*80));
      try {
        const c=document.querySelector('#gamerenderer canvas');
        if(c){ const r=c.getBoundingClientRect(); const cx=r.left+r.width/2+(Math.random()*40-20), cy=r.top+r.height/2+(Math.random()*40-20);
          c.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:cx,clientY:cy})); }
      } catch(_) {}
    }
    // Basic bow steering with lead prediction; hold Z yourself.
    mod.bow = {enabled:false, held:false, left:false, right:false, lastTick:0, autoFire:false, _alignedAt:0, speed:60, gravity:197};
    function bowKey(name,down,key,code,keyCode) {
        if (mod.bow[name] === down) return;
        mod.bow[name] = down;
        emitKey(down,key,code,keyCode);
    };
    function stopBow() {
        bowKey("left",false,"ArrowLeft","ArrowLeft",37);
        bowKey("right",false,"ArrowRight","ArrowRight",39);
    };
    mod.stopBow = stopBow;
    window.addEventListener("keydown",function(e) {
        if (e.isTrusted && e.code === "KeyZ" && !(e.target instanceof Element && e.target.closest("input,textarea,select,[contenteditable=true]"))) mod.bow.held = true;
    },true);
    window.addEventListener("keyup",function(e) {
        if (e.isTrusted && e.code === "KeyZ") { mod.bow.held = false; stopBow(); }
    },true);
    window.addEventListener("blur",function() { mod.bow.held = false; stopBow(); });
    setInterval(function() {
        if (mod.bow.lastTick && performance.now() - mod.bow.lastTick > 1500) { mod.bow.held = false; stopBow(); mod.bow.lastTick = 0; }
    },500);
    // Ballistic solver: target offset (dx, dy), launch speed v, gravity g
    // (+y down). Returns the flatter launch angle (radians) or null if the
    // target is out of range / behind the shooter.
    function solveAimAngle(dx, dy, v, g) {
        if (Math.abs(dx) < 1e-3) return dy > 0 ? Math.PI / 2 : -Math.PI / 2;
        if (dx < 0) return null;                              // bow can't fire backward
        const A = 0.5 * g * dx * dx / (v * v);
        const B = dx;
        const C = A - dy;
        const disc = B * B - 4 * A * C;
        if (disc < 0) return null;                            // out of range
        const u = (-B + Math.sqrt(disc)) / (2 * A);           // flatter arc
        return Math.atan(u);
    }
    // Signed shortest angular difference, wrapped to [-π, π].
    function angleDiff(a, b) {
        let d = a - b;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        return d;
    }
    // ---- self-improving bow aim (concept from ethyr's Bonk.io Aimbot) ----
    // Each in-range shot is scored after release: the signed angular miss
    // against the target's closest approach updates a per-distance-bucket
    // bias that systematically corrects solver error (speed/gravity model
    // mismatch, release latency). Persisted in localStorage.
    mod.aimLearn = { bias: {}, shots: 0, hits: 0, enabled: false, pending: [] };
    try {
      const savedAim = JSON.parse(localStorage.getItem('stAimLearn') || 'null');
      if (savedAim && savedAim.bias && typeof savedAim.bias === 'object') {
        mod.aimLearn.bias = savedAim.bias;
        mod.aimLearn.shots = Number(savedAim.shots) || 0;
        mod.aimLearn.hits = Number(savedAim.hits) || 0;
      }
    } catch (e) {}
    const saveAimLearn = () => {
      try { localStorage.setItem('stAimLearn', JSON.stringify({ bias: mod.aimLearn.bias, shots: mod.aimLearn.shots, hits: mod.aimLearn.hits })); } catch (e) {}
    };
    const aimBucket = dist => Math.max(0, Math.min(15, Math.floor(dist / 6)));
    function trackAimShots(state) {
      const L = mod.aimLearn;
      // release flush: anything still held as _shot when Z lifts becomes pending
      if (mod.bow._shot) {
        if (!mod.bow.held || !mod.bow.enabled) {
          if (L.enabled) L.pending.push(mod.bow._shot);
          mod.bow._shot = null;
        }
      }
      if (!L.pending.length || !state || !Array.isArray(state.discs)) return;
      const now = performance.now();
      for (let i = L.pending.length - 1; i >= 0; i--) {
        const sh = L.pending[i];
        const t = state.discs[sh.target];
        if (t && Number.isFinite(t.x) && Number.isFinite(t.y)) {
          const rx = t.x - sh.sx, ry = t.y - sh.sy;
          const along = rx * Math.cos(sh.aim) + ry * Math.sin(sh.aim);
          if (along > 0) {
            const delta = angleDiff(Math.atan2(ry, rx), sh.aim);
            if (sh.minDelta === undefined || Math.abs(delta) < Math.abs(sh.minDelta)) sh.minDelta = delta;
          }
        }
        if (now - sh.at > 1800) {
          const b = L.bias[sh.bucket] || 0;
          const hitWindow = Math.atan2(1.3, Math.max(sh.dist, 1)) * 1.3;
          if (sh.minDelta !== undefined && Math.abs(sh.minDelta) < hitWindow) {
            L.hits++; L.bias[sh.bucket] = Math.abs(b) < 0.004 ? 0 : b * 0.85;
          } else {
            const corr = Math.max(-0.25, Math.min(0.25, (sh.minDelta || 0) * 0.3));
            const next = b * 0.75 + corr;
            L.bias[sh.bucket] = Math.abs(next) < 0.004 ? 0 : Math.max(-0.6, Math.min(0.6, next));
          }
          L.shots++; saveAimLearn();
          L.pending.splice(i, 1);
        }
      }
    }
    mod.runBow = function(state,me) {
        mod.bow.lastTick = performance.now();
        trackAimShots(state);
        const typing = document.activeElement && document.activeElement.matches("input,textarea,select,[contenteditable=true]");
        if (!mod.bow.enabled || !mod.bow.held || typing ||
            !me || !Number.isFinite(me.da) ||
            !Number.isFinite(me.x) || !Number.isFinite(me.y)) {
            stopBow(); mod.bow._alignedAt = 0; return;
        }
        // ---- closest valid enemy ----
        let target = null, targetIdx = -1, bestDist = Infinity;
        for (let i = 0; i < state.discs.length; i++) {
            const other = state.discs[i];
            if (i === mod.myId || !other) continue;
            if (!Number.isFinite(other.x) || !Number.isFinite(other.y)) continue;
            if (me.team > 1 && other.team === me.team) continue;
            const d = Math.hypot(other.x - me.x, other.y - me.y);
            if (d < bestDist) { bestDist = d; target = other; targetIdx = i; }
        }
        if (!target) { stopBow(); mod.bow._alignedAt = 0; return; }

        const SPEED = mod.bow.speed || 60;
        const G = mod.bow.gravity || 197;
        const HIT_R = 0.9;                       // approx disc radius

        // ---- lead + ballistic convergence (time <-> angle iterate) ----
        let aimAngle = null;
        let t = bestDist / SPEED;
        for (let it = 0; it < 5; it++) {
            const px = target.x + (target.xv || 0) * t;
            const py = target.y + (target.yv || 0) * t;
            const a = solveAimAngle(px - me.x, py - me.y, SPEED, G);
            if (a === null) { aimAngle = null; break; }
            aimAngle = a;
            const cosA = Math.max(Math.cos(a), 0.1);
            const newT = Math.abs(px - me.x) / (SPEED * cosA);
            if (Math.abs(newT - t) < 0.005) break;
            t = newT;
        }
        const inRange = aimAngle !== null;
        if (!inRange) {
            // Out of range: face the target so the player can reposition,
            // but never auto-fire a doomed shot.
            aimAngle = Math.atan2(target.y - me.y, target.x - me.x);
            mod.bow._alignedAt = 0;
        } else if (mod.aimLearn.enabled) {
            // Learned bias corrects systematic solver error per distance bucket.
            aimAngle += (mod.aimLearn.bias[aimBucket(bestDist)] || 0);
            mod.bow._shot = { target: targetIdx, aim: aimAngle, at: performance.now(), sx: me.x, sy: me.y, dist: bestDist, bucket: aimBucket(bestDist) };
        }
        const diff = angleDiff(aimAngle, me.da * Math.PI / 180);

        // Distance-scaled windows: atan2(HIT_R, dist) is the angular half-width
        // of the target disc — the tolerances self-scale with range.
        const angularRadius = Math.max(0.008, Math.atan2(HIT_R, bestDist));
        const deadzone = angularRadius * 0.5;
        const fireTolerance = angularRadius * 0.8;

        // ---- auto-release once the aim has settled ----
        if (mod.bow.autoFire && inRange) {
            if (Math.abs(diff) < fireTolerance) {
                if (!mod.bow._alignedAt) mod.bow._alignedAt = performance.now();
                else if (performance.now() - mod.bow._alignedAt > 100) {
                    mod.bow._alignedAt = 0;
                    mod.bow.held = false;
                    stopBow();
                    emitKey(false, 'z', 'KeyZ', 90);
                    return;
                }
            } else mod.bow._alignedAt = 0;
        }

        // ---- steer ----
        const direction = Math.abs(diff) < deadzone ? 0 : (diff > 0 ? 1 : -1);
        bowKey("left", direction === -1, "ArrowLeft", "ArrowLeft", 37);
        bowKey("right", direction === 1, "ArrowRight", "ArrowRight", 39);
    };
    box.querySelector("#st-bow").onclick = function() {
        mod.bow.enabled = !mod.bow.enabled;
        if (!mod.bow.enabled) stopBow();
        this.textContent = "Bow aimbot: " + (mod.bow.enabled ? "on" : "off");
        mod.status = mod.bow.enabled ? "Hold Z to aim; release Z to shoot." : "Bow aimbot off."; update();
    };
    const searchInput = box.querySelector('#st-room-search');
    // Single writer for row visibility: applyRoomFilters (hoisted from the
    // feature pack) owns search + full/GMM/mod-top so the two can never fight.
    searchInput.addEventListener('input', () => applyRoomFilters());
    let highlight=false;
    const highlightStyle=document.createElement('style'); highlightStyle.textContent='.st-chat-highlight{outline:1px solid #ffdc54!important;background-color:#f2c74a33!important}'; document.head.appendChild(highlightStyle);
    function highlightNodes(node) {
      if(!highlight || !(node instanceof Element)) return;
      const text=node.textContent || ''; if (text.includes('!')) node.classList.add('st-chat-highlight');
    }
    for (const id of ['newbonklobby_chat_content','ingamechatbox']) { const target=document.getElementById(id); if(target) new MutationObserver(records => { for(const rec of records) for(const n of rec.addedNodes) highlightNodes(n); }).observe(target,{childList:true,subtree:true}); }
    box.querySelector('#st-highlight').onclick = e => { highlight=!highlight; e.currentTarget.textContent='Chat highlights: '+(highlight?'on':'off'); if(!highlight) document.querySelectorAll('.st-chat-highlight').forEach(n=>n.classList.remove('st-chat-highlight')); };
    const activity=box.querySelector('#st-activity'); let activityLines=[];
    mod.roomEvent = (id, pkt) => { let label=({24:'Kick/ban event received',29:'Map update received',40:'Replay event received'})[id]; if (id === 30) label = 'Player ' + (pkt && pkt[1] !== undefined ? pkt[1] : '?') + ' is typing'; if(!label) return; activityLines.push(new Date().toLocaleTimeString()+' · '+label); activityLines=activityLines.slice(-15); activity.textContent=activityLines.join('\n'); activity.style.whiteSpace='pre-line'; };
    const debug = box.querySelector('#st-debug');
    const patchReportEl = box.querySelector('#st-patch-report');
    const refreshDebug = () => {
      const age = mod.state ? Math.round(performance.now()-mod.state.at) : null;
      const stepAge = mod.lastStepAt ? Math.round(performance.now()-mod.lastStepAt) : null;
      const stepText = stepAge === null ? 'waiting' : stepAge < 400 ? 'live' : stepAge < 3000 ? 'lagging' : 'stale';
      debug.textContent = 'Hook: ' + (mod.patched ? 'installed' : 'not detected') + ' | Player: ' + (mod.myId === null ? 'unknown' : mod.myId) + ' | Host: ' + (mod.hostId === null ? 'unknown' : mod.hostId) + ' | Disc: ' + (age !== null && age < 1000 ? 'live' : 'not detected') + ' | Step: ' + stepText + ' (' + mod.steps + ') | Mode: ' + (mod.mode || 'off') + ' | Registry: ' + (Array.isArray(window.bonkCodeInjectors) ? window.bonkCodeInjectors.length : 0) + ' | Own loader failures: ' + mod.compat.failed;
      if (patchReportEl) {
        const r = mod.patchReport;
        patchReportEl.textContent = (!r || !r.phases || !r.phases.length)
          ? 'Not patched yet (waiting for the game to load).'
          : r.phases.join('\n') + (r.anchors.length ? '\n' + r.anchors.join('\n') : '') + '\nsyntax: ' + r.syntax + (r.reverted ? ' — REVERTED to stock game' : '');
      }
      // keep the bot button honest when it is toggled from chat
      const aiBtn = box.querySelector('#st-ai');
      if (aiBtn && window.__bonkMenuAi && typeof window.__bonkMenuAi.state === 'function') {
        const on = !!window.__bonkMenuAi.state();
        if (aiBtn.textContent !== 'Autonomous bot: ' + (on ? 'on' : 'off')) {
          aiBtn.textContent = 'Autonomous bot: ' + (on ? 'on' : 'off');
        }
      }
    };
    setInterval(refreshDebug, 500); refreshDebug();
    // ==================== v3.3 FEATURE PACK ====================
    // Persistent settings: registered toggles auto-restore and are covered
    // by Export/Import on the Rooms page.
    const NL = String.fromCharCode(10);
    let S = {}; try { S = JSON.parse(localStorage.getItem('stMenuSettings') || '{}') || {}; } catch (e) { S = {}; }
    const applyFns = {};
    const persist = () => { try { localStorage.setItem('stMenuSettings', JSON.stringify(S)); } catch (e) {} };
    function stToggle(btnId, key, def, label, onChange) {
      const btn = box.querySelector('#' + btnId);
      if (!btn) return () => false;
      let v = (typeof S[key] === 'boolean') ? S[key] : !!def;
      const render = () => { btn.textContent = label + ': ' + (v ? 'on' : 'off'); };
      const set = nv => { v = !!nv; S[key] = v; render(); persist(); try { if (onChange) onChange(v); } catch (e) { mod.log('toggle ' + key, e); } };
      applyFns[key] = set;
      btn.onclick = () => set(!v);
      render();
      if (v) setTimeout(() => { try { if (onChange) onChange(true); } catch (e) {} }, 0);
      return () => v;
    }
    // ---- FPS sampling (shared by HUD, session stats and the FPS corner) ----
    let fps = 0, fpsFrames = 0, fpsAt = performance.now();
    const fpsTick = () => { fpsFrames++; requestAnimationFrame(fpsTick); };
    requestAnimationFrame(fpsTick);
    setInterval(() => {
      const now = performance.now();
      fps = Math.round(fpsFrames * 1000 / Math.max(now - fpsAt, 1));
      fpsFrames = 0; fpsAt = now;
    }, 500);
    // ---- ESP flags consumed by the world overlay ----
    window.__stEsp = window.__stEsp || { lines: false, rings: false, names: false, hitbox: false, vectors: false, deathline: false, arrowpath: false };
    const esp = window.__stEsp;
    stToggle('st-esp-lines', 'espLines', false, 'ESP lines', v => esp.lines = v);
    stToggle('st-esp-rings', 'espRings', false, 'Player rings', v => esp.rings = v);
    stToggle('st-esp-names', 'espNames', false, 'Name tags', v => esp.names = v);
    stToggle('st-hitbox', 'espHitbox', false, 'Hitbox ring', v => esp.hitbox = v);
    stToggle('st-vectors', 'espVectors', false, 'Velocity vectors', v => esp.vectors = v);
    stToggle('st-deathline', 'espDeath', false, 'Death line', v => esp.deathline = v);
    stToggle('st-arrowpath', 'espArrow', false, 'Arrow preview', v => esp.arrowpath = v);
    // ---- per-player hide (applied every frame by the overlay) ----
    window.__stHideNames = Array.isArray(S.hideNames) ? S.hideNames.slice() : [];
    const hideInput = box.querySelector('#st-hide-name');
    box.querySelector('#st-hide-add').onclick = () => {
      const n = (hideInput.value || '').trim().toLowerCase();
      if (!n) return;
      if (!window.__stHideNames.includes(n)) window.__stHideNames.push(n);
      S.hideNames = window.__stHideNames.slice(); persist();
      hideInput.value = '';
      mod.status = 'Hiding "' + n + '" locally (skin masked as white circle).'; update();
    };
    box.querySelector('#st-hide-clear').onclick = () => {
      window.__stHideNames.length = 0;
      S.hideNames = []; persist();
      mod.status = 'All players visible again.'; update();
    };
    // ---- HUD + FPS corner ----
    const hudEl = document.createElement('div');
    hudEl.style.cssText = 'position:fixed;left:8px;top:8px;z-index:2147483645;background:#0a1214dd;color:#9ff0b2;font:11px ui-monospace,monospace;padding:6px 9px;border:1px solid #2c4a38;border-radius:7px;pointer-events:none;display:none;white-space:pre';
    document.body.appendChild(hudEl);
    const fpsEl = document.createElement('div');
    fpsEl.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:2147483645;background:#0a1214dd;color:#ffe567;font:12px ui-monospace,monospace;padding:4px 8px;border:1px solid #4a462c;border-radius:7px;pointer-events:none;display:none';
    document.body.appendChild(fpsEl);
    stToggle('st-hud', 'hudOn', false, 'HUD', v => hudEl.style.display = v ? 'block' : 'none');
    stToggle('st-fps', 'fpsOn', false, 'FPS counter', v => fpsEl.style.display = v ? 'block' : 'none');
    setInterval(() => {
      if (fpsEl.style.display !== 'none') fpsEl.textContent = fps + ' fps';
      if (hudEl.style.display !== 'none') {
        const pos = mod.state ? mod.state.x.toFixed(1) + ', ' + mod.state.y.toFixed(1) : 'no disc';
        hudEl.textContent = 'FPS ' + fps + '   step ' + mod.steps + NL + 'pos ' + pos + (mod.myId !== null ? '   id ' + mod.myId : '');
      }
    }, 400);
    // ---- screenshot ----
    box.querySelector('#st-screenshot').onclick = () => {
      try {
        const c = document.querySelector('#gamerenderer canvas');
        if (!c) { mod.status = 'Game canvas not found.'; update(); return; }
        const a = document.createElement('a');
        a.href = c.toDataURL('image/png');
        a.download = 'bonk-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png';
        a.style.display = 'none';
        document.body.appendChild(a);   // Firefox needs the anchor in the DOM
        a.click();
        a.remove();
        mod.status = 'Screenshot requested (WebGL canvases may come out blank).'; update();
      } catch (e) { mod.status = 'Screenshot failed: ' + e.message; update(); }
    };
    // ---- zoom + dimmer ----
    const zoomInput = box.querySelector('#st-zoom'), zoomVal = box.querySelector('#st-zoom-val');
    const applyZoom = z => {
      z = Math.max(50, Math.min(200, Number(z) || 100));
      const g = document.getElementById('gamerenderer');
      if (g) { g.style.transform = z === 100 ? '' : 'scale(' + (z / 100) + ')'; g.style.transformOrigin = 'center center'; }
      zoomVal.textContent = z + '%'; zoomInput.value = z;
      if (z !== (S.zoom || 100)) mod.samples = []; // screen→world affine is stale after a zoom change
      S.zoom = z; persist();
    };
    zoomInput.oninput = () => applyZoom(zoomInput.value);
    box.querySelector('#st-zoom-reset').onclick = () => applyZoom(100);
    applyZoom(typeof S.zoom === 'number' ? S.zoom : 100);
    const dimEl = document.createElement('div');
    dimEl.style.cssText = 'position:fixed;inset:0;background:#000;z-index:2147483645;pointer-events:none;display:none';
    document.body.appendChild(dimEl);
    const dimInput = box.querySelector('#st-dim'), dimVal = box.querySelector('#st-dim-val');
    const applyDim = pct => {
      pct = Math.max(0, Math.min(80, Number(pct) || 0));
      dimEl.style.display = pct > 0 ? 'block' : 'none';
      dimEl.style.opacity = String(pct / 100);
      dimVal.textContent = pct + '%'; dimInput.value = pct;
      S.dim = pct; persist();
    };
    dimInput.oninput = () => applyDim(dimInput.value);
    applyDim(typeof S.dim === 'number' ? S.dim : 0);
    // ---- room list: hide full / hide GMM / modded on top (timer, no observer
    // loop with the built-in search filter) ----
    const roomF = { full: false, gmm: false, modtop: false };
    function applyRoomFilters() {
      const table = document.getElementById('roomlisttable');
      if (!table) return;
      const q = (searchInput.value || '').toLowerCase().trim();
      const rows = [...table.querySelectorAll('tbody tr')];
      const toTop = [];
      rows.forEach(row => {
        const t = (row.textContent || '').toLowerCase();
        let show = !q || t.includes(q);
        if (show && roomF.full) {
          // regex on the whole row text: cell textContent arrives concatenated
          // ("Room2/2"), so token-splitting is unreliable across layouts
          const m = t.match(/(\d+)\s*\/\s*(\d+)/);
          if (m) { const a = Number(m[1]), b = Number(m[2]); if (b > 0 && a >= b) show = false; }
        }
        if (show && roomF.gmm && t.includes('gmm')) show = false;
        row.style.display = show ? '' : 'none';
        if (roomF.modtop && t.includes('gmm')) toTop.push(row);
      });
      const tbody = table.querySelector('tbody');
      if (tbody) {
        rows.forEach((r, i) => { if (r._stOrder === undefined) r._stOrder = i; });
        if (roomF.modtop) {
          tbody.dataset.reordered = '1';
          toTop.forEach(r => { if (tbody.firstChild !== r) tbody.insertBefore(r, tbody.firstChild); });
        } else if (tbody.dataset.reordered === '1') {
          [...tbody.children].sort((a, b) => (a._stOrder || 0) - (b._stOrder || 0)).forEach(r => tbody.appendChild(r));
          tbody.dataset.reordered = '';
        }
      }
    }
    stToggle('st-hidefull', 'hideFull', false, 'Hide full rooms', v => { roomF.full = v; applyRoomFilters(); });
    stToggle('st-hidegmm', 'hideGmm', false, 'Hide GMM rooms', v => { roomF.gmm = v; applyRoomFilters(); });
    stToggle('st-modtop', 'modTop', false, 'Modded on top', v => { roomF.modtop = v; applyRoomFilters(); });
    setInterval(applyRoomFilters, 1200);
    // ---- audible alert helper (watcher / room changes) ----
    let _audio;
    function beep(msg) {
      try {
        _audio ||= new (window.AudioContext || window.webkitAudioContext)(); // one shared context
        if (_audio.state === 'suspended') _audio.resume();
        const o = _audio.createOscillator(), g = _audio.createGain();
        o.connect(g); g.connect(_audio.destination);
        o.frequency.value = 880; g.gain.value = 0.07;
        o.start(); o.stop(_audio.currentTime + 0.18);
      } catch (e) {}
      try {
        const old = document.title; let n = 0;
        const iv = setInterval(() => { document.title = (n % 2) ? old : '!! ' + (msg || 'ALERT'); if (++n > 6) { clearInterval(iv); document.title = old; } }, 500);
      } catch (e) {}
    }
    // ---- room watcher: alert when the room list changes while armed ----
    let watchCache = '';
    stToggle('st-watch', 'watchOn', false, 'Room watcher', v => {
      const t = document.getElementById('roomlisttable');
      watchCache = t ? (t.innerText || t.textContent || '') : '';
      if (v) { mod.status = 'Watcher armed — you will hear a beep when the room list changes.'; update(); }
    });
    setInterval(() => {
      if (!S.watchOn) return;
      const t = document.getElementById('roomlisttable');
      if (!t) return;
      const now = t.innerText || t.textContent || '';
      if (!now || now === watchCache) return;
      watchCache = now;
      beep('rooms');
      mod.status = 'Room list changed — check for an open slot.'; update();
    }, 2000);
    // ---- one-click rejoin: clicks the first visible room row ----
    box.querySelector('#st-rejoin').onclick = () => {
      try {
        const table = document.getElementById('roomlisttable');
        if (!table) { mod.status = 'Room list not loaded.'; update(); return; }
        const rows = [...table.querySelectorAll('tbody tr')].filter(r => r.style.display !== 'none');
        const target = rows.find(r => r.querySelector('button, a, input')) || rows[0];
        if (!target) { mod.status = 'No visible room to join.'; update(); return; }
        const btn = target.querySelector('button, a, input[type=button]') || target;
        btn.click();
        mod.status = 'Join clicked: ' + (target.textContent || '').trim().slice(0, 48); update();
      } catch (e) { mod.status = 'Rejoin failed: ' + e.message; update(); }
    };
    // ---- auto-vote: upvote ~4s after the round-end vote window appears ----
    let voteSeenAt = 0;
    stToggle('st-autovote', 'autoVote', false, 'Auto-vote', () => { voteSeenAt = 0; });
    setInterval(() => {
      if (!S.autoVote) return;
      const w = document.getElementById('ingamevotewindow');
      if (!w || getComputedStyle(w).display === 'none') { voteSeenAt = 0; return; }
      if (!voteSeenAt) { voteSeenAt = performance.now(); return; }
      if (performance.now() - voteSeenAt > 4000) {
        const up = document.getElementById('ingamevotewindow_upvote');
        if (up) { up.click(); voteSeenAt = performance.now() + 600000; mod.status = 'Auto-voted: Good map.'; update(); }
      }
    }, 1000);
    // ---- chat: timestamps, anti-spam, mute list (lazy observers) ----
    let muteNames = (S.muteList || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
    const muteInput = box.querySelector('#st-mute-list');
    muteInput.value = S.muteList || '';
    muteInput.addEventListener('change', () => { S.muteList = muteInput.value; persist(); muteNames = S.muteList.split(',').map(x => x.trim().toLowerCase()).filter(Boolean); });
    let lastMsg = { text: '', at: 0 };
    function processChatNode(node) {
      processChatNodeBase(node);
      try { stTranslateNode(node); } catch (e) {}
    }
    function processChatNodeBase(node) {
      if (!node || node.nodeType !== 1) return;
      if (node.dataset && node.dataset.stProcessed === '1') return; // no double timestamps
      if (node.dataset) node.dataset.stProcessed = '1';
      const text = node.textContent || '';
      if (!text) return;
      if (muteNames.length) {
        const low = text.toLowerCase();
        for (const n of muteNames) { if (low.startsWith(n + ':') || low.startsWith(n + ' ') || low.startsWith(n)) { node.style.display = 'none'; return; } }
      }
      if (S.antiSpam) {
        const now = performance.now();
        if (text === lastMsg.text && now - lastMsg.at < 5000) { node.style.display = 'none'; return; }
        lastMsg = { text, at: now };
      }
      if (S.chatTime) {
        const s = document.createElement('span');
        s.textContent = '[' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '] ';
        s.style.color = '#7d9c8f';
        node.insertBefore(s, node.firstChild);
      }
    }
    stToggle('st-chattime', 'chatTime', false, 'Chat timestamps');
    stToggle('st-antispam', 'antiSpam', false, 'Anti-spam');
    const chatObserved = {};
    const chatObsWait = setInterval(() => {
      let all = true;
      for (const id of ['newbonklobby_chat_content', 'ingamechatcontent']) {
        if (chatObserved[id]) continue;
        const target = document.getElementById(id);
        if (!target) { all = false; continue; }
        chatObserved[id] = true;
        new MutationObserver(recs => {
          for (const r of recs) for (const n of r.addedNodes) if (S.chatTime || S.antiSpam || S.translateOn || muteNames.length) processChatNode(n);
        }).observe(target, { childList: true });
      }
      if (all) clearInterval(chatObsWait);
    }, 1000);
    box.querySelector('#st-clearchat').onclick = () => {
      let n = 0;
      for (const id of ['newbonklobby_chat_content', 'ingamechatcontent']) {
        const el = document.getElementById(id);
        if (el) { n += el.childElementCount; el.innerHTML = ''; }
      }
      mod.status = 'Chat cleared (' + n + ' messages).'; update();
    };
    // ---- typing indicator: send 24 when typing (best-effort) ----
    stToggle('st-typing', 'typingOut', false, 'Typing indicator');
    let typeSentAt = 0;
    const typingAttach = setInterval(() => {
      let found = 0;
      for (const id of ['newbonklobby_chat_input', 'ingamechatinputtext']) {
        const inp = document.getElementById(id);
        if (!inp || inp._stTyping) { if (inp) found++; continue; }
        inp._stTyping = true; found++;
        inp.addEventListener('input', () => {
          if (!S.typingOut || !mod.currentSocket || mod.currentSocket.readyState !== 1) return;
          const now = performance.now();
          if (now - typeSentAt < 1500 || !inp.value.trim()) return;
          typeSentAt = now;
          try { mod.currentSocket.send('42[24]'); } catch (e) {}
        });
        // sent-message history with Up/Down recall
        inp.addEventListener('keydown', e => {
          if (e.key === 'Enter' && inp.value.trim()) { chatHist.unshift(inp.value.trim()); if (chatHist.length > 20) chatHist.pop(); histIdx = -1; try { localStorage.setItem('stChatHist', JSON.stringify(chatHist)); } catch (err) {} }
          else if (e.key === 'ArrowUp' && chatHist.length) { e.preventDefault(); histIdx = Math.min(histIdx + 1, chatHist.length - 1); inp.value = chatHist[histIdx]; }
          else if (e.key === 'ArrowDown' && chatHist.length) { e.preventDefault(); histIdx = Math.max(histIdx - 1, -1); inp.value = histIdx < 0 ? '' : chatHist[histIdx]; }
        });
      }
      if (found >= 2) clearInterval(typingAttach);
    }, 1000);
    let chatHist = [], histIdx = -1;
    try { chatHist = JSON.parse(localStorage.getItem('stChatHist') || '[]') || []; } catch (e) {}
    // ---- quick macro bar (F1-F6) ----
    let macros = [];
    try { macros = JSON.parse(localStorage.getItem('stMacros') || '[]') || []; } catch (e) {}
    const macroBar = box.querySelector('#st-macrobar');
    const saveMacros = () => { try { localStorage.setItem('stMacros', JSON.stringify(macros)); } catch (e) {} };
    function insertChatText(text) {
      const inp = document.getElementById('newbonklobby_chat_input') || document.getElementById('ingamechatinputtext');
      if (!inp) { mod.status = 'Chat input not found.'; update(); return; }
      inp.value = text; inp.focus();
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      mod.status = 'Macro inserted — press Enter to send.'; update();
    }
    function renderMacros() {
      macroBar.innerHTML = '';
      for (let i = 0; i < 6; i++) {
        const b = document.createElement('button');
        b.type = 'button';
        const m = macros[i];
        b.textContent = 'F' + (i + 1) + ' ' + (m ? (m.length > 14 ? m.slice(0, 14) + '...' : m) : '-');
        b.title = m ? 'Insert: ' + m : 'Click to set macro F' + (i + 1);
        b.style.cssText = 'min-height:28px;padding:4px 8px;font-size:11px;max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
        b.onclick = () => {
          if (macros[i]) insertChatText(macros[i]);
          else { const v = prompt('Macro for F' + (i + 1)); if (v) { macros[i] = v; saveMacros(); renderMacros(); } }
        };
        b.oncontextmenu = e => { e.preventDefault(); const v = prompt('Edit macro F' + (i + 1), macros[i] || ''); if (v === null) return; macros[i] = v || undefined; saveMacros(); renderMacros(); };
        macroBar.appendChild(b);
      }
    }
    renderMacros();
    // ---- button tracer (Diagnostics) + notes / chat-macro persistence ----
    mod.traceOn = false;
    mod.traceLines = [];
    mod.trace = msg => {
      if (!mod.traceOn) return;
      mod.traceLines.push(new Date().toLocaleTimeString() + ' ' + msg);
      if (mod.traceLines.length > 200) mod.traceLines.shift();
      const logEl = box.querySelector('#st-trace-log');
      if (logEl) { logEl.value = mod.traceLines.join('\n'); logEl.scrollTop = logEl.scrollHeight; }
    };
    const recBtn = box.querySelector('#st-record');
    if (recBtn) recBtn.onclick = () => {
      mod.traceOn = !mod.traceOn;
      recBtn.textContent = mod.traceOn ? 'Stop' : 'Start';
      const head = box.querySelector('.st-tracehead b');
      if (head) head.textContent = 'BUTTON TRACER · ' + (mod.traceOn ? 'ON' : 'OFF');
      if (mod.traceOn) mod.trace('recording started');
      mod.status = mod.traceOn ? 'Tracer recording button activity.' : 'Tracer stopped (' + mod.traceLines.length + ' lines).';
      update();
    };
    const clearTraceBtn = box.querySelector('#st-clear');
    if (clearTraceBtn) clearTraceBtn.onclick = () => {
      mod.traceLines = [];
      const l = box.querySelector('#st-trace-log');
      if (l) l.value = '';
      mod.status = 'Trace cleared.'; update();
    };
    const copyTraceBtn = box.querySelector('#st-copy');
    if (copyTraceBtn) copyTraceBtn.onclick = async () => {
      const text = mod.traceLines.join('\n');
      if (!text) { mod.status = 'Trace is empty — hit Start first.'; update(); return; }
      try { await navigator.clipboard.writeText(text); mod.status = 'Trace copied (' + mod.traceLines.length + ' lines).'; }
      catch (e) { window.prompt('Copy the trace:', text); mod.status = 'Clipboard blocked — copy from the prompt.'; }
      update();
    };
    const conBtn = box.querySelector('#st-debug-console');
    if (conBtn) {
      conBtn.textContent = 'Console: ' + (mod.debug ? 'on' : 'off');
      conBtn.onclick = () => { mod.debug = !mod.debug; try { localStorage.setItem('stDebug', mod.debug ? '1' : '0'); } catch (err) {} conBtn.textContent = 'Console: ' + (mod.debug ? 'on' : 'off'); };
    }
    box.addEventListener('click', e => { if (mod.traceOn && e.target && e.target.id) mod.trace('click ' + e.target.id); }, true);
    const notesEl = box.querySelector('#st-notes');
    if (notesEl) { try { notesEl.value = localStorage.getItem('stNotes') || ''; } catch (e) {} }
    const saveNotesBtn = box.querySelector('#st-save-notes');
    if (saveNotesBtn) saveNotesBtn.onclick = () => {
      try { localStorage.setItem('stNotes', notesEl.value); mod.status = 'Notes saved (' + notesEl.value.length + ' chars).'; }
      catch (e) { mod.status = 'Notes save failed: ' + e.message; }
      update();
    };
    const macroEl = box.querySelector('#st-macro');
    if (macroEl) { try { macroEl.value = localStorage.getItem('stMacro') || ''; } catch (e) {} }
    const saveMacroBtn = box.querySelector('#st-save-macro');
    if (saveMacroBtn) saveMacroBtn.onclick = () => {
      try { localStorage.setItem('stMacro', macroEl.value); mod.status = 'Chat macro saved.'; }
      catch (e) { mod.status = 'Save failed: ' + e.message; }
      update();
    };
    const insertMacroBtn = box.querySelector('#st-insert-macro');
    if (insertMacroBtn) insertMacroBtn.onclick = () => {
      if (!macroEl.value) { mod.status = 'Write a macro first.'; update(); return; }
      insertChatText(macroEl.value);
    };
    window.addEventListener('keydown', e => {
      if (!e.key || e.key.length !== 2 || e.key[0] !== 'F' || '123456'.indexOf(e.key[1]) < 0) return;
      if (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable=true]')) return;
      const i = Number(e.key[1]) - 1;
      if (!macros[i]) return;
      e.preventDefault();
      insertChatText(macros[i]);
    }, true);
    // ---- map history + session stats ----
    let mapHist = [];
    try { mapHist = JSON.parse(localStorage.getItem('stMapHist') || '[]') || []; } catch (e) {}
    const mapHistEl = box.querySelector('#st-maphistory');
    const renderMapHist = () => { mapHistEl.textContent = mapHist.length ? mapHist.map(m => m.t + '  ' + m.name).join(NL) : 'No maps yet'; };
    renderMapHist();
    let lastMap = '';
    setInterval(() => {
      const el = document.getElementById('ingamemapcredit_name');
      if (!el) return;
      const name = (el.textContent || '').trim();
      if (!name || name === lastMap) return;
      lastMap = name;
      mapHist.unshift({ t: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), name });
      if (mapHist.length > 10) mapHist.pop();
      try { localStorage.setItem('stMapHist', JSON.stringify(mapHist)); } catch (e) {}
      renderMapHist();
    }, 3000);
    const session = { rounds: 0, started: Date.now(), live: false, staleAt: 0 };
    mod.onStepHooks.push(s => {
        window.__stArrow = (mod.state && mod.bow && mod.bow.held && Number.isFinite(mod.state.da)) ? { da: mod.state.da } : null;
        if (mod.state) { if (!session.live) { session.live = true; session.rounds++; if (mod.bots) mod.bots.hist = {}; } session.staleAt = 0; }
        else if (session.live) { if (!session.staleAt) session.staleAt = Date.now(); else if (Date.now() - session.staleAt > 3000) session.live = false; }
    });
    const sessionEl = box.querySelector('#st-session');
    setInterval(() => {
      const up = Math.round((Date.now() - session.started) / 1000);
      const pos = mod.state ? '(' + mod.state.x.toFixed(1) + ', ' + mod.state.y.toFixed(1) + ')' : '-';
      sessionEl.textContent = 'Rounds: ' + session.rounds + '   Steps: ' + mod.steps + '   Uptime: ' + up + 's' + NL + 'Pos: ' + pos + '   FPS: ' + fps;
    }, 1000);
    // ---- export / import all settings ----
    box.querySelector('#st-export').onclick = async () => {
      const json = JSON.stringify(S);
      try { await navigator.clipboard.writeText(json); mod.status = 'Settings copied to clipboard (' + json.length + ' chars).'; }
      catch (e) { window.prompt('Copy your settings:', json); mod.status = 'Clipboard blocked — copy from the prompt.'; }
      update();
    };
    function applySettingsObj(obj) {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('expected a settings object');
      if (Object.keys(obj).length > 100) throw new Error('too many settings');
      const allowed = new Set([...Object.keys(S), ...Object.keys(applyFns), 'zoom', 'heavyMode', 'afkSecs', 'dim', 'hideNames', 'muteList']);
      const clean = {};
      for (const [key, value] of Object.entries(obj)) {
        if (!allowed.has(key)) continue;
        if (typeof value === 'boolean' || typeof value === 'string' && value.length <= 2000 || typeof value === 'number' && Number.isFinite(value) || Array.isArray(value) && value.length <= 100 && value.every(x => typeof x === 'string' && x.length <= 100)) clean[key] = value;
      }
      if (Object.prototype.hasOwnProperty.call(clean, 'heavyMode') && !['collision', 'proximity', 'tap'].includes(clean.heavyMode)) delete clean.heavyMode;
      if (Object.prototype.hasOwnProperty.call(clean, 'zoom')) clean.zoom = Math.max(50, Math.min(200, clean.zoom));
      if (Object.prototype.hasOwnProperty.call(clean, 'dim')) clean.dim = Math.max(0, Math.min(80, clean.dim));
      if (Object.prototype.hasOwnProperty.call(clean, 'afkSecs')) clean.afkSecs = Math.max(15, Math.min(300, clean.afkSecs));
      S = Object.assign({}, S, clean);
      persist();
      for (const k in applyFns) if (typeof S[k] === 'boolean') applyFns[k](S[k]);
      if (typeof S.zoom === 'number') applyZoom(S.zoom);
      if (typeof S.heavyMode === 'string' && heavyModeSel) { heavyModeSel.value = S.heavyMode; mod.bots.heavyMode = S.heavyMode; }
      if (typeof S.afkSecs === 'number' && afkSecs) { mod.afkSecs = Math.max(15, Math.min(300, S.afkSecs)); afkSecs.value = mod.afkSecs; }
      if (typeof S.dim === 'number') applyDim(S.dim);
      if (Array.isArray(S.hideNames)) { window.__stHideNames.length = 0; window.__stHideNames.push(...S.hideNames); } // mutate in place: overlay holds this reference
      if (typeof S.muteList === 'string') { muteInput.value = S.muteList; muteNames = S.muteList.split(',').map(x => x.trim().toLowerCase()).filter(Boolean); }
      mod.status = 'Settings imported.'; update();
    }
    box.querySelector('#st-import').onclick = () => {
      const json = window.prompt('Paste settings JSON:');
      if (!json) return;
      try { applySettingsObj(JSON.parse(json)); } catch (e) { mod.status = 'Import failed: ' + e.message; update(); }
    };
    // file-based settings: download a JSON file / load one back
    const importFile = box.querySelector('#st-import-file');
    const importBtn = box.querySelector('#st-import-btn');
    if (importBtn && importFile) importBtn.onclick = () => importFile.click();
    if (importFile) importFile.onchange = () => {
      const f = importFile.files && importFile.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => { try { applySettingsObj(JSON.parse(rd.result)); } catch (e) { mod.status = 'Import failed: ' + e.message; update(); } importFile.value = ''; };
      rd.onerror = () => { mod.status = 'Import failed: could not read file.'; update(); };
      rd.readAsText(f);
    };
    const exportDl = box.querySelector('#st-export-dl');
    if (exportDl) exportDl.onclick = () => {
      try {
        const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'bonk-menu-settings.json';
        a.style.display = 'none';
        document.body.appendChild(a); a.click();
        setTimeout(() => { try { URL.revokeObjectURL(a.href); a.remove(); } catch (_) {} }, 4000);
        mod.status = 'Settings file downloaded.'; update();
      } catch (e) { mod.log('export file', e); }
    };
    // ---- bot sub-controls: heavy mode, bow auto-release, AFK interval ----
    const heavyModeSel = box.querySelector('#st-heavy-mode');
    if (heavyModeSel) {
      heavyModeSel.value = S.heavyMode || 'collision';
      mod.bots.heavyMode = heavyModeSel.value;
      heavyModeSel.onchange = () => { mod.bots.heavyMode = heavyModeSel.value; S.heavyMode = heavyModeSel.value; persist(); };
    }
    stToggle('st-bow-auto', 'bowAuto', false, 'Bow auto-release', v => { mod.bow.autoFire = v; });
    const afkSecs = box.querySelector('#st-afk-secs');
    if (afkSecs) {
      afkSecs.value = S.afkSecs || 60;
      mod.afkSecs = Number(afkSecs.value) || 60;
      afkSecs.onchange = () => { mod.afkSecs = Math.max(15, Math.min(300, Number(afkSecs.value) || 60)); afkSecs.value = mod.afkSecs; S.afkSecs = mod.afkSecs; persist(); };
    }
    // ==================== v3.4 FEATURE PACK ====================
    // ---- aim learning controls ----
    stToggle('st-aimlearn', 'aimLearnOn', false, 'Aim learning', v => { mod.aimLearn.enabled = v; });
    const aimStat = box.querySelector('#st-aimlearn-stat');
    const renderAimStat = () => {
      if (!aimStat) return;
      const buckets = Object.keys(mod.aimLearn.bias).length;
      aimStat.textContent = 'Aim learning: ' + mod.aimLearn.shots + ' shots · ' + mod.aimLearn.hits + ' hits · ' + buckets + ' distance buckets';
    };
    renderAimStat();
    setInterval(renderAimStat, 2000);
    const aimResetBtn = box.querySelector('#st-aimlearn-reset');
    if (aimResetBtn) aimResetBtn.onclick = () => {
      mod.aimLearn.bias = {}; mod.aimLearn.shots = 0; mod.aimLearn.hits = 0;
      mod.aimLearn.pending.length = 0; saveAimLearn(); renderAimStat();
      mod.status = 'Aim learning reset.'; update();
    };
    // ---- physics playground (host; restart-snapshot transforms) ----
    const queueTransform = (label, fn) => {
      if (mod.hostId === null || mod.myId !== mod.hostId) { mod.status = 'Only the host can run physics actions.'; update(); return false; }
      if (!mod.restartReady) { mod.status = 'Restart hook unavailable — physics action needs it (see Diagnostics).'; update(); return false; }
      if (!mod.state || performance.now() - mod.state.at > 3000) { mod.status = 'No live round state.'; update(); return false; }
      mod.stateTransforms.push(fn);
      mod.status = label + ' queued; waiting for next physics step…'; update();
      return true;
    };
    const physFreeze = () => queueTransform('Freeze all', copy => {
      for (const d of copy.discs) {
        if (d && Number.isFinite(d.x)) { d.xv = 0; d.yv = 0; if (Number.isFinite(d.av)) d.av = 0; }
      }
      if (Array.isArray(copy.projectiles)) for (const pr of copy.projectiles) {
        if (pr && typeof pr === 'object') { if (Number.isFinite(pr.xv)) pr.xv = 0; if (Number.isFinite(pr.yv)) pr.yv = 0; }
      }
    });
    const physBurst = () => queueTransform('Knockback burst', copy => {
      const me = mod.state;
      for (let i = 0; i < copy.discs.length; i++) {
        const d = copy.discs[i];
        if (!d || !Number.isFinite(d.x) || i === mod.myId) continue;
        const dx = d.x - me.x, dy = d.y - me.y, dist = Math.hypot(dx, dy) || 1;
        const k = 14 / (1 + dist * 0.12);
        d.xv = (Number.isFinite(d.xv) ? d.xv : 0) + dx / dist * k;
        d.yv = (Number.isFinite(d.yv) ? d.yv : 0) + dy / dist * k;
      }
    });
    const physCatapult = () => queueTransform('Catapult', copy => {
      for (const d of copy.discs) {
        if (d && Number.isFinite(d.x)) { d.xv = (Number.isFinite(d.xv) ? d.xv : 0) * 0.3; d.yv = -12; }
      }
    });
    const physScatter = () => queueTransform('Scatter', copy => {
      for (const d of copy.discs) {
        if (d && Number.isFinite(d.x)) { d.xv = (Math.random() * 2 - 1) * 10; d.yv = (Math.random() * 2 - 1) * 10; }
      }
    });
    box.querySelector('#st-phys-freeze').onclick = physFreeze;
    box.querySelector('#st-phys-burst').onclick = physBurst;
    box.querySelector('#st-phys-catapult').onclick = physCatapult;
    box.querySelector('#st-phys-scatter').onclick = physScatter;
    // ---- gravity (engine hook when patched; next-round fallback otherwise) ----
    const gravSel = box.querySelector('#st-gravity'), gravCustom = box.querySelector('#st-gravity-custom'), gravStatus = box.querySelector('#st-gravity-status');
    const applyGravity = pct => {
      pct = Number(pct);
      if (!Number.isFinite(pct)) { mod.status = 'Gravity: enter a percentage (-300 to 300).'; update(); return false; }
      pct = Math.max(-300, Math.min(300, pct));
      const y = pct * 20 / 100;
      window.__stGravityY = y;
      let live = false;
      if (window.__stGravity && typeof window.__stGravity.set === 'function') {
        try { window.__stGravity.set(y); live = true; } catch (e) {}
      }
      S.gravityPct = pct; persist();
      const msg = 'Gravity: ' + pct + '% (' + y.toFixed(1) + ')' + (live ? ' — engine setter applied live.' : ' — no engine hook; applies at next round start if the anchor patched.');
      if (gravStatus) gravStatus.textContent = msg;
      mod.status = msg; update();
      return true;
    };
    box.querySelector('#st-gravity-set').onclick = () => {
      applyGravity(gravSel.value === 'custom' ? gravCustom.value : gravSel.value);
    };
    // ---- quick chat wheel (hold Insert) — concept from zeloo's quick chats ----
    let wheelMsgs = [];
    try { wheelMsgs = JSON.parse(localStorage.getItem('stQuickWheel') || 'null') || []; } catch (e) {}
    const wheelDefaults = ['Hello!', 'GG', 'Good game', 'Nice shot!', 'Oops, sorry', 'BRB', 'Thanks!', 'Goodbye!'];
    if (!Array.isArray(wheelMsgs)) wheelMsgs = [];
    wheelMsgs = wheelMsgs.filter(x => typeof x === 'string').slice(0, 8);
    while (wheelMsgs.length < 8) wheelMsgs.push(wheelDefaults[wheelMsgs.length]);
    const saveWheel = () => { try { localStorage.setItem('stQuickWheel', JSON.stringify(wheelMsgs)); } catch (e) {} };
    function sendChatMsg(msg) {
      msg = String(msg || '').trim().slice(0, 150);
      if (!msg) return false;
      try {
        if (window.__bonkProto && typeof window.__bonkProto.sendChat === 'function' && window.__bonkProto.sendChat(msg)) {
          mod.status = 'Sent: ' + msg; update(); return true;
        }
      } catch (e) {}
      insertChatText(msg);
      return false;
    }
    const wheelBar = box.querySelector('#st-wheelbar');
    const renderWheelBar = () => {
      if (!wheelBar) return;
      wheelBar.innerHTML = '';
      for (let i = 0; i < 8; i++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = (i + 1) + ' ' + (wheelMsgs[i].length > 12 ? wheelMsgs[i].slice(0, 12) + '…' : wheelMsgs[i]);
        b.title = 'Send: ' + wheelMsgs[i];
        b.style.cssText = 'font-size:10px;padding:3px 7px;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
        b.onclick = () => sendChatMsg(wheelMsgs[i]);
        b.oncontextmenu = e => {
          e.preventDefault();
          const v = window.prompt('Quick-wheel slot ' + (i + 1) + ':', wheelMsgs[i]);
          if (v === null) return;
          wheelMsgs[i] = v.trim().slice(0, 150) || wheelDefaults[i];
          saveWheel(); renderWheelBar();
        };
        wheelBar.appendChild(b);
      }
    };
    renderWheelBar();
    // Radial overlay: hold the wheel key, point at a slice, release to send.
    const wheelEl = document.createElement('div');
    wheelEl.style.cssText = 'position:fixed;z-index:2147483647;display:none;width:300px;height:300px;pointer-events:none;font:12px sans-serif';
    document.body.appendChild(wheelEl);
    let wheelOpen = false, wheelPick = -1, wheelCx = 0, wheelCy = 0;
    const wheelPickAt = (x, y) => {
      const dx = x - wheelCx, dy = y - wheelCy, dist = Math.hypot(dx, dy);
      if (dist < 36) return -1;
      const ang = Math.atan2(dy, dx);
      return ((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8;
    };
    const renderWheel = () => {
      wheelEl.innerHTML = '';
      const parts = [];
      for (let i = 0; i < 8; i++) {
        const ang = (i - 2.5) * (Math.PI / 4); // 8 slices, first at top-ish
        const x = 150 + Math.cos(ang) * 100, y = 150 + Math.sin(ang) * 100;
        const on = i === wheelPick;
        parts.push('<div style="position:absolute;left:' + (x - 62) + 'px;top:' + (y - 22) + 'px;width:124px;padding:6px 4px;text-align:center;border-radius:10px;background:' + (on ? '#2c6bd8ee' : '#12222cdd') + ';color:#fff;border:1px solid ' + (on ? '#7fb2ff' : '#2c4756') + '">' + String(wheelMsgs[i]).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])) + '</div>');
      }
      parts.push('<div style="position:absolute;left:112px;top:112px;width:76px;height:76px;border-radius:50%;background:#0a1214dd;border:1px solid #2c4756;color:#9fd8ea;display:flex;align-items:center;justify-content:center;text-align:center">wheel</div>');
      wheelEl.innerHTML = parts.join('');
    };
    const openWheel = (x, y) => {
      wheelOpen = true; wheelPick = -1; wheelCx = x; wheelCy = y;
      wheelEl.style.left = (x - 150) + 'px'; wheelEl.style.top = (y - 150) + 'px';
      renderWheel(); wheelEl.style.display = 'block';
    };
    const closeWheel = send => {
      if (!wheelOpen) return;
      wheelOpen = false; wheelEl.style.display = 'none';
      if (send && wheelPick >= 0) sendChatMsg(wheelMsgs[wheelPick]);
      wheelPick = -1;
    };
    window.addEventListener('pointermove', e => {
      if (!wheelOpen) return;
      const pick = wheelPickAt(e.clientX, e.clientY);
      if (pick !== wheelPick) { wheelPick = pick; renderWheel(); }
    }, true);
    window.addEventListener('keydown', e => {
      if (e.isTrusted && e.code === 'Insert' && !e.repeat && !(e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable=true]'))) {
        e.preventDefault();
        if (!S.wheelOn || wheelOpen) return;
        openWheel(typeof e.clientX === 'number' && (e.clientX || e.clientY) ? e.clientX : window.innerWidth / 2, typeof e.clientY === 'number' && (e.clientX || e.clientY) ? e.clientY : window.innerHeight / 2);
      } else if (wheelOpen && e.code === 'Escape') { e.preventDefault(); closeWheel(false); }
    }, true);
    window.addEventListener('keyup', e => {
      if (e.isTrusted && e.code === 'Insert' && wheelOpen) { e.preventDefault(); closeWheel(true); }
    }, true);
    stToggle('st-wheel', 'wheelOn', false, 'Quick wheel');
    // ---- name style packets (experimental) — protocol observed in Rainbow Name ----
    let nameHue = 0, nameRainbowAt = 0, origStyle = null;
    const hsl2rgb = (h, s, l) => {
      const f = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
      return [Math.round(f(p, q, h + 1 / 3) * 255), Math.round(f(p, q, h) * 255), Math.round(f(p, q, h - 1 / 3) * 255)];
    };
    const currentName = () => {
      try {
        if (typeof window.username === 'string' && window.username) return window.username;
        if (window.__stBridgeEx && typeof window.__stBridgeEx.getName === 'function') return window.__stBridgeEx.getName() || '';
      } catch (e) {}
      return '';
    };
    const applyNameStyle = (rgb, broadcast) => {
      const nm = currentName();
      try {
        if (typeof window.allstyles === 'object' && window.allstyles && nm) window.allstyles[nm] = rgb;
        window.mystyle = rgb.slice ? rgb.slice() : rgb;
      } catch (e) {}
      if (!broadcast) return;
      const payload = { type: 'style', from: nm, style: rgb };
      try {
        if (window.__bonkProto && typeof window.__bonkProto.send === 'function' && window.__bonkProto.send(4, payload)) return;
      } catch (e) {}
      try {
        if (mod.currentSocket && mod.currentSocket.readyState === 1) mod.currentSocket.send('42' + JSON.stringify([4, payload]));
      } catch (e) {}
    };
    const rememberStyle = () => {
      if (origStyle !== null) return;
      try {
        origStyle = (Array.isArray(window.mystyle) && window.mystyle.length) ? window.mystyle.slice() : [0, 0, 0];
      } catch (e) { origStyle = [0, 0, 0]; }
    };
    setInterval(() => {
      if (!S.nameRainbow) return;
      const now = performance.now();
      if (now - nameRainbowAt < 330) return;
      nameRainbowAt = now;
      rememberStyle();
      nameHue = (nameHue + 14) % 360;
      applyNameStyle(hsl2rgb(nameHue / 360, 1, 0.5), true);
    }, 120);
    stToggle('st-namerainbow', 'nameRainbow', false, 'Rainbow name', v => {
      if (v) { rememberStyle(); mod.status = 'Rainbow name on (experimental style packets).'; }
      else if (origStyle) { applyNameStyle(origStyle.slice(), true); mod.status = 'Name color restored.'; }
      update();
    });
    box.querySelector('#st-namecolor-set').onclick = () => {
      rememberStyle();
      const hex = box.querySelector('#st-namecolor').value || '#ff5f5f';
      const rgb = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
      applyNameStyle(rgb, true);
      mod.status = 'Name color set to ' + hex + ' (experimental).'; update();
    };
    box.querySelector('#st-namecolor-reset').onclick = () => {
      if (S.nameRainbow && box.querySelector('#st-namerainbow')) box.querySelector('#st-namerainbow').click();
      if (origStyle) applyNameStyle(origStyle.slice(), true);
      mod.status = 'Name style restored.'; update();
    };
    // ==================== v3.5 FEATURE PACK ====================
    // Harvested from: Chat Typing Indicator (586025), Account Switcher (543342),
    // Automatic Re-Join (456707), ChatGPT Integration (470447, MIT) and the
    // Music & Live Chat Translator (569820). See HARVEST.md for licenses.
    // ---- typing display: lobby avatar bubbles + in-game "X is typing…" line ----
    const names = mod.playerNames = mod.playerNames || {};
    const typingTimers = {};
    let typingLineEl = null, typingHooked = false;
    const TYPING_CLEAR_MS = 3000;
    function stEnsureIngameHook() {
      const chatEl = document.getElementById('ingamechatcontent');
      if (!chatEl || typingHooked) return chatEl;
      typingHooked = true;
      const originalAppend = chatEl.appendChild.bind(chatEl);
      chatEl.appendChild = function (node) {
        const result = originalAppend(node);
        const indicator = document.getElementById('st-typing-line');
        if (indicator && indicator !== node) originalAppend(indicator);
        return result;
      };
      return chatEl;
    }
    function stTypingLineRender(typers) {
      const chatEl = stEnsureIngameHook();
      if (!chatEl) return;
      let el = document.getElementById('st-typing-line');
      if (!typers.size) { if (el) el.remove(); typingLineEl = null; return; }
      const label = [...typers].map(id => names[id] || ('Player ' + id));
      const text = label.length === 1 ? label[0] + ' is typing…' : label.slice(0, -1).join(', ') + ' and ' + label[label.length - 1] + ' are typing…';
      const isNew = !el;
      let span;
      if (!el) {
        el = document.createElement('div'); el.id = 'st-typing-line'; el.style.cssText = 'padding:1px 4px;';
        span = document.createElement('span'); span.style.cssText = 'color:#AA88FF;font-style:italic;';
        el.appendChild(span); chatEl.appendChild(el);
      } else span = el.firstElementChild;
      span.textContent = text;
      chatEl.scrollTop = chatEl.scrollHeight;
      typingLineEl = el;
      if (isNew) stWakeChat();
    }
    const gameTypers = new Set();
    function stBubbleSvg() {
      return '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 2C6.5 2 2 5.6 2 10c0 2.6 1.6 4.9 4 6.3-.1.9-.5 2.1-1.4 3.2-.2.2-.1.5.2.5 1.8-.2 3.4-1 4.5-1.8 .9.2 1.8.3 2.7.3 5.5 0 10-3.6 10-8s-4.5-8-10-8z" fill="#E6007A" stroke="#ffffff" stroke-width="1.2"/><circle cx="8" cy="10" r="1.3" fill="#ffffff"/><circle cx="12" cy="10" r="1.3" fill="#ffffff"/><circle cx="16" cy="10" r="1.3" fill="#ffffff"/></svg>';
    }
    function stLobbyBadge(id) {
      const name = names[id];
      if (!name) return;
      let entry = null;
      for (const n of document.getElementsByClassName('newbonklobby_playerentry_name')) {
        if (n.textContent === name) { entry = n.parentElement; break; }
      }
      const avatar = entry && entry.querySelector('.newbonklobby_playerentry_avatar');
      if (!avatar) return;
      if (getComputedStyle(avatar).position === 'static') avatar.style.position = 'relative';
      let badge = avatar.querySelector('.st-typing-bubble');
      if (!badge) {
        badge = document.createElement('div');
        badge.className = 'st-typing-bubble';
        badge.style.cssText = 'position:absolute;top:-4px;left:-4px;width:16px;height:16px;z-index:200;pointer-events:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.4))';
        badge.innerHTML = stBubbleSvg();
        avatar.appendChild(badge);
      }
      clearTimeout(typingTimers['b' + id]);
      typingTimers['b' + id] = setTimeout(() => { const b = badge; if (b && b.parentElement) b.remove(); }, TYPING_CLEAR_MS);
    }
    function stTypingShow(id) {
      if (!S.typingDisplay || !Number.isInteger(id)) return;
      const inGame = (function () { const gr = document.getElementById('gamerenderer'); return !!(gr && gr.style.visibility !== 'hidden'); })();
      if (inGame) {
        gameTypers.add(id);
        stTypingLineRender(gameTypers);
        clearTimeout(typingTimers[id]);
        typingTimers[id] = setTimeout(() => { gameTypers.delete(id); stTypingLineRender(gameTypers); }, TYPING_CLEAR_MS);
      } else stLobbyBadge(id);
    }
    function stTypingClear(id) {
      clearTimeout(typingTimers[id]); clearTimeout(typingTimers['b' + id]);
      gameTypers.delete(id); stTypingLineRender(gameTypers);
    }
    // Double-Enter chat nudge (reveals the log without stealing focus; inputs
    // are emptied first so nothing is ever sent).
    function stWakeChat() {
      try {
        const lobbyInput = document.getElementById('newbonklobby_chat_input');
        const gameInput = document.getElementById('ingamechatinputtext');
        if (!lobbyInput || !gameInput) return;
        if (document.activeElement === gameInput || document.activeElement === lobbyInput) return;
        const sl = lobbyInput.value, sg = gameInput.value;
        lobbyInput.value = ''; gameInput.value = '';
        const fire = () => { const e = document.createEvent('HTMLEvents'); e.initEvent('keydown', true, false); e.keyCode = 13; document.dispatchEvent(e); };
        fire(); fire();
        lobbyInput.value = sl; gameInput.value = sg;
      } catch (e) {}
    }
    // Names + typing packets ride the existing packet taps.
    (function () {
      const prev = freeJoin.onPacket;
      if (typeof prev !== 'function') return;
      freeJoin.onPacket = function (packet, socket) {
        try {
          if (Array.isArray(packet)) {
            if (packet[0] === 3 && Array.isArray(packet[3])) packet[3].forEach((p, i) => { if (p && p.userName) names[i] = p.userName; });
            else if (packet[0] === 4 && Number.isInteger(packet[1]) && typeof packet[3] === 'string') names[packet[1]] = packet[3];
            else if (packet[0] === 5 && Number.isInteger(packet[1])) { delete names[packet[1]]; stTypingClear(packet[1]); }
          }
        } catch (e) {}
        return prev.call(this, packet, socket);
      };
      const prevEv = mod.roomEvent;
      mod.roomEvent = (id, pkt) => {
        try { if (id === 30) stTypingShow(pkt && pkt[1]); } catch (e) {}
        if (prevEv) prevEv(id, pkt);
      };
    })();
    stToggle('st-typing-display', 'typingDisplay', false, 'Typing display');
    // ---- auto rejoin (flow harvested from Automatic Re-Join, GPL-3.0) ----
    let rejoinBusy = false, rejoinTries = 0;
    stToggle('st-autorejoin', 'autoRejoin', false, 'Auto rejoin');
    setInterval(() => {
      if (!S.autoRejoin || rejoinBusy) return;
      const t = document.getElementById('sm_connectingWindow_text');
      if (!t) return;
      const txt = t.innerText || t.textContent || '';
      if (!/room_full|no_entry_client/.test(txt)) return;
      if (rejoinTries >= 5) { rejoinTries = 0; mod.status = 'Auto rejoin: gave up after 5 attempts.'; update(); return; }
      rejoinBusy = true; rejoinTries++;
      const pass = (document.getElementById('roomlistjoinpasswordtext') || {}).value || '';
      mod.status = 'Auto rejoin: attempt ' + rejoinTries + ' (room full / no entry).'; update();
      setTimeout(() => { const c = document.getElementById('sm_connectingWindowCancelButton'); if (c) c.click(); }, 1000);
      setTimeout(() => { const j = document.getElementById('roomlistjoinbutton'); if (j) j.click(); }, 2000);
      setTimeout(() => {
        const w = document.getElementById('roomlistjoinpasswordwindowcontainer');
        if (w && w.style.visibility === 'visible') {
          const pi = document.getElementById('roomlistjoinpasswordtext');
          if (pi) pi.value = pass;
          setTimeout(() => { const pj = document.getElementById('roomlistpassjoinbutton'); if (pj) pj.click(); rejoinBusy = false; }, 1500);
        } else rejoinBusy = false;
        setTimeout(() => { rejoinTries = 0; }, 60000);
      }, 3000);
    }, 1500);
    // ---- AI assistant (harvested from ChatGPT Integration, MIT) ----
    const ai = {
      key: (function () { try { return localStorage.getItem('stAiKey') || ''; } catch (e) { return ''; } })(),
      model: S.aiModel || 'gpt-4o-mini',
      endpoint: S.aiEndpoint || 'https://api.openai.com/v1/chat/completions',
      trigger: S.aiTrigger || 'gpt',
      busy: false
    };
    const aiKey = box.querySelector('#st-chatgpt-key'), aiModel = box.querySelector('#st-chatgpt-model'),
      aiEndpoint = box.querySelector('#st-chatgpt-endpoint'), aiTrigger = box.querySelector('#st-chatgpt-trigger');
    if (aiKey) { aiKey.value = ai.key; aiKey.addEventListener('change', () => { ai.key = aiKey.value.trim(); try { localStorage.setItem('stAiKey', ai.key); } catch (e) {} }); }
    if (aiModel) { aiModel.value = ai.model; aiModel.addEventListener('change', () => { ai.model = aiModel.value.trim() || 'gpt-4o-mini'; S.aiModel = ai.model; persist(); }); }
    if (aiEndpoint) { aiEndpoint.value = ai.endpoint; aiEndpoint.addEventListener('change', () => { ai.endpoint = aiEndpoint.value.trim() || 'https://api.openai.com/v1/chat/completions'; S.aiEndpoint = ai.endpoint; persist(); }); }
    if (aiTrigger) { aiTrigger.value = ai.trigger; aiTrigger.addEventListener('change', () => { ai.trigger = (aiTrigger.value || 'gpt').trim().toLowerCase(); S.aiTrigger = ai.trigger; persist(); }); }
    function askAi(message) {
      if (ai.busy) return;
      if (!ai.key) { mod.status = 'AI assistant: set an API key first.'; update(); return; }
      ai.busy = true;
      mod.status = 'AI assistant: thinking…'; update();
      const payload = {
        model: ai.model,
        max_tokens: 300,
        temperature: 1,
        frequency_penalty: 0.2,
        presence_penalty: -1,
        stop: ['#', ';'],
        messages: [{ role: 'user', content: message }]
      };
      fetch(ai.endpoint, {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + ai.key },
        body: JSON.stringify(payload)
      }).then(r => r.json()).then(data => {
        const reply = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        if (!reply) throw new Error('no choices in response');
        sendChatMsg('AI: ' + String(reply).replace(/\s+/g, ' ').trim().slice(0, 150));
      }).catch(e => {
        mod.status = 'AI assistant: request failed (' + e.message + ').'; update();
      }).then(() => { ai.busy = false; });
    }
    stToggle('st-chatgpt', 'chatGptOn', false, 'AI assistant');
    window.__stPreChat = text => {
      try {
        if (S.chatGptOn && ai.trigger && text.toLowerCase().includes(ai.trigger)) {
          askAi(text);
          return true;
        }
      } catch (e) {}
      return false;
    };
    // ---- live chat translator (endpoint harvested from the Music & Translator script) ----
    const trCache = new Map();
    function stTranslateNode(node) {
      if (!S.translateOn || !node || node.nodeType !== 1) return;
      if (node.dataset && node.dataset.stTranslated) return;
      const raw = (node.textContent || '').trim();
      if (!raw || raw.startsWith('[') || raw.startsWith('↳') || raw.startsWith('*')) return;
      const idx = raw.indexOf(': ');
      const msg = idx > 0 && idx < 24 ? raw.slice(idx + 2) : raw;
      if (!msg || msg.length < 2) return;
      const lang = (box.querySelector('#st-translate-lang') || {}).value || 'en';
      const apply = (translated, detected) => {
        if (!translated) return;
        if (node.dataset) node.dataset.stTranslated = '1';
        const line = document.createElement('div');
        line.style.cssText = 'color:#8fd6a8;font-size:11px;font-style:italic;padding-left:8px';
        line.textContent = '↳ ' + translated + (detected && detected !== lang ? ' (' + detected + ')' : '');
        node.appendChild(line);
      };
      const key = lang + '|' + msg;
      if (trCache.has(key)) { const c = trCache.get(key); apply(c.t, c.d); return; }
      fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' + encodeURIComponent(lang) + '&dt=t&q=' + encodeURIComponent(msg))
        .then(r => r.json())
        .then(data => {
          const t = (data && data[0] ? data[0].map(s => s && s[0] ? s[0] : '').join('') : '') || '';
          const d = data && data[2] ? data[2] : '';
          if (t) { trCache.set(key, { t, d }); if (trCache.size > 300) trCache.delete(trCache.keys().next().value); apply(t, d); }
        })
        .catch(() => {
          const st = box.querySelector('#st-translate-status');
          if (st) st.textContent = 'Translate: request failed (network/CORS).';
        });
    }
    stToggle('st-translate', 'translateOn', false, 'Live translate', v => {
      const st = box.querySelector('#st-translate-status');
      if (st) st.textContent = v ? 'Translate: on — incoming lines get a translation below them.' : 'Translate: off';
    });
    // ---- account switcher (harvested flow; vault encrypted with Web Crypto) ----
    const acc = {
      data: null, key: null, activeUser: '',
      supported: !!(window.crypto && crypto.subtle && crypto.subtle.importKey),
      maxVaultChars: 1024 * 1024,
      decodeVault(raw) {
        if (typeof raw !== 'string' || raw.length > acc.maxVaultChars) throw new Error('vault file is too large');
        const v = JSON.parse(raw);
        if (!v || v.v !== 1 || typeof v.salt !== 'string' || typeof v.iv !== 'string' || typeof v.data !== 'string') throw new Error('not a vault file');
        const decode = (value, expected, max) => {
          if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error('invalid vault encoding');
          const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
          if (expected !== null && bytes.length !== expected || bytes.length > max) throw new Error('invalid vault field size');
          return bytes;
        };
        const salt = decode(v.salt, 16, 16), iv = decode(v.iv, 12, 12), data = decode(v.data, null, 512 * 1024);
        if (data.length < 16) throw new Error('invalid vault ciphertext');
        return { salt, iv, data };
      },
      validateData(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid account data');
        const keys = Object.keys(value);
        if (keys.length > 100) throw new Error('too many accounts in vault');
        const clean = Object.create(null);
        for (const username of keys) {
          if (!username || username.length > 128 || typeof value[username] !== 'string' || !value[username] || value[username].length > 1024) throw new Error('invalid account entry');
          clean[username] = value[username];
        }
        return clean;
      },
      async derive(pass, salt) {
        const enc = new TextEncoder();
        const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
        return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      },
      async save() {
        if (!acc.key || !acc.data) return false;
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const salt = acc.salt || crypto.getRandomValues(new Uint8Array(16));
        acc.salt = salt;
        const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, acc.key, new TextEncoder().encode(JSON.stringify(acc.data)));
        const b64 = u8 => btoa(String.fromCharCode(...u8));
        try {
          localStorage.setItem('stAcctVault', JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), data: btoa(String.fromCharCode(...new Uint8Array(ct))) }));
          return true;
        } catch (e) { return false; }
      },
      async unlock(pass) {
        if (!acc.supported) return 'no-webcrypto';
        if (!pass) return 'empty';
        try {
          const raw = localStorage.getItem('stAcctVault');
          if (raw) {
            const { salt, iv, data } = acc.decodeVault(raw);
            const key = await acc.derive(pass, salt);
            const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
            const parsed = JSON.parse(new TextDecoder().decode(pt));
            acc.data = acc.validateData(parsed);
            acc.key = key; acc.salt = salt;
            return 'ok';
          }
          const salt = crypto.getRandomValues(new Uint8Array(16));
          acc.key = await acc.derive(pass, salt); acc.salt = salt; acc.data = Object.create(null);
          await acc.save();
          return 'created';
        } catch (e) { return 'bad-pass'; }
      }
    };
    function accRender() {
      const list = box.querySelector('#st-acc-list');
      if (!list) return;
      list.innerHTML = '';
      if (!acc.data) { list.textContent = 'Vault locked — set a master passphrase first.'; return; }
      const keys = Object.keys(acc.data).sort();
      if (!keys.length) { list.textContent = 'No accounts saved yet. Log in once and capture will store it.'; return; }
      for (const u of keys) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:6px;align-items:center;margin:2px 0';
        const loginBtn = document.createElement('button');
        loginBtn.type = 'button'; loginBtn.textContent = u; loginBtn.style.cssText = 'font-size:11px;padding:2px 8px;max-width:180px;overflow:hidden;text-overflow:ellipsis';
        loginBtn.onclick = () => {
          const lu = document.getElementById('loginwindow_username'), lp = document.getElementById('loginwindow_password'), ls = document.getElementById('loginwindow_submitbutton');
          if (!lu || !lp || !ls) { mod.status = 'Accounts: login window not found (open the login screen first).'; update(); return; }
          lu.value = u; lp.value = acc.data[u]; ls.click();
          mod.status = 'Accounts: logging in as ' + u + '.'; update();
        };
        const delBtn = document.createElement('button');
        delBtn.type = 'button'; delBtn.textContent = '✕'; delBtn.title = 'Click twice to delete';
        delBtn.onclick = () => {
          if (delBtn.dataset.armed === '1') { delete acc.data[u]; acc.save(); accRender(); return; }
          delBtn.dataset.armed = '1'; delBtn.textContent = 'sure?'; setTimeout(() => { delBtn.dataset.armed = ''; delBtn.textContent = '✕'; }, 2500);
        };
        row.append(loginBtn, delBtn);
        list.appendChild(row);
      }
    }
    function accCapture(username, password) {
      if (!S.accCapture || typeof username !== 'string' || !username || username.length > 128 || typeof password !== 'string' || !password || password.length > 1024) return;
      if (!acc.data) { const st = box.querySelector('#st-acc-status'); if (st) st.textContent = 'Login seen, but the vault is locked — unlock to save accounts.'; return; }
      if (acc.data[username] === password) return;
      if (!Object.prototype.hasOwnProperty.call(acc.data, username) && Object.keys(acc.data).length >= 100) {
        const st = box.querySelector('#st-acc-status');
        if (st) st.textContent = 'Account vault is full (100 accounts maximum).';
        return;
      }
      acc.data[username] = password;
      acc.activeUser = username;
      acc.save();
      accRender();
      const st = box.querySelector('#st-acc-status');
      if (st) st.textContent = 'Saved account "' + username + '" (encrypted, this browser only).';
    }
    try {
      if (!XMLHttpRequest.prototype.__stAccHook) {
        XMLHttpRequest.prototype.__stAccHook = true;
        const origAccSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.send = function (body) {
          this.addEventListener('load', () => {
            try {
              const url = this.responseURL || '';
              if (!/login_legacy\.php|account_changepassword\.php/.test(url)) return;
              const res = JSON.parse(this.responseText);
              if (res.r !== 'success') return;
              const params = Object.fromEntries(new URLSearchParams(String(body || '')));
              if (/login_legacy\.php/.test(url)) { acc.activeUser = params.username || acc.activeUser; accCapture(params.username, params.password); }
              else if (params.newpass) accCapture(acc.activeUser, params.newpass);
            } catch (e) {}
          });
          return origAccSend.apply(this, [body]);
        };
      }
    } catch (e) {}
    stToggle('st-acc-capture', 'accCapture', false, 'Account capture', v => {
      const st = box.querySelector('#st-acc-status');
      if (st && v && !acc.supported) st.textContent = 'Accounts: Web Crypto unavailable in this browser.';
    });
    const accPass = box.querySelector('#st-acc-pass');
    box.querySelector('#st-acc-unlock').onclick = async () => {
      const st = box.querySelector('#st-acc-status');
      const pass = (accPass.value || '');
      if (!pass) { if (st) st.textContent = 'Accounts: enter a master passphrase first.'; return; }
      const res = await acc.unlock(pass);
      if (st) st.textContent = res === 'ok' ? 'Vault unlocked.'
        : res === 'created' ? 'New vault created — pick this passphrase carefully, it cannot be recovered.'
        : res === 'bad-pass' ? 'Wrong passphrase (or corrupt vault).'
        : res === 'no-webcrypto' ? 'Accounts: Web Crypto unavailable in this browser.' : 'Accounts: empty passphrase.';
      accRender();
    };
    box.querySelector('#st-acc-export').onclick = () => {
      const raw = localStorage.getItem('stAcctVault');
      if (!raw) { const st = box.querySelector('#st-acc-status'); if (st) st.textContent = 'Accounts: nothing to export yet.'; return; }
      const blob = new Blob([raw], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'bonk-accounts-vault.json';
      document.body.appendChild(a); a.click();
      setTimeout(() => { try { URL.revokeObjectURL(a.href); a.remove(); } catch (e) {} }, 4000);
    };
    const accFile = box.querySelector('#st-acc-import-file');
    box.querySelector('#st-acc-import').onclick = () => accFile.click();
    accFile.onchange = () => {
      const f = accFile.files && accFile.files[0];
      if (!f) return;
      const st = box.querySelector('#st-acc-status');
      if (f.size > acc.maxVaultChars) {
        if (st) st.textContent = 'Import failed: vault file is too large.';
        accFile.value = '';
        return;
      }
      const rd = new FileReader();
      rd.onload = () => {
        try {
          const raw = String(rd.result || '');
          acc.decodeVault(raw);
          localStorage.setItem('stAcctVault', raw);
          acc.key = null; acc.data = null; accRender();
          if (st) st.textContent = 'Vault imported — unlock it with its own passphrase.';
        } catch (e) {
          if (st) st.textContent = 'Import failed: ' + e.message;
        }
        accFile.value = '';
      };
      rd.onerror = () => {
        if (st) st.textContent = 'Import failed: could not read file.';
        accFile.value = '';
      };
      rd.readAsText(f);
    };
    accRender();
    // ---- music player (YouTube mini-player; concept from the Music & Translator script) ----
    const musicBox = document.createElement('div');
    musicBox.style.cssText = 'position:fixed;right:16px;bottom:16px;width:320px;z-index:2147483646;display:none;background:#0a1214ee;border:1px solid #2c4756;border-radius:8px;overflow:hidden;box-shadow:0 8px 24px #0008';
    const musicBar = document.createElement('div');
    musicBar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:4px 8px;background:#12222c;cursor:grab;font:11px sans-serif;color:#9fd8ea';
    musicBar.innerHTML = '<span>♪ Music</span><button type="button" id="st-music-x" style="font-size:11px">✕</button>';
    const musicFrame = document.createElement('iframe');
    musicFrame.style.cssText = 'width:100%;height:180px;border:0;display:block';
    musicFrame.allow = 'autoplay; encrypted-media';
    musicFrame.setAttribute('title', 'Music player');
    musicBox.append(musicBar, musicFrame);
    document.body.appendChild(musicBox);
    musicBar.querySelector('#st-music-x').onclick = () => { musicFrame.src = 'about:blank'; musicBox.style.display = 'none'; };
    let musicDrag = null;
    musicBar.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      const r = musicBox.getBoundingClientRect();
      musicDrag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
      try { musicBar.setPointerCapture(e.pointerId); } catch (err) {}
    });
    window.addEventListener('pointermove', e => {
      if (!musicDrag || e.pointerId !== musicDrag.id) return;
      musicBox.style.left = Math.max(0, Math.min(window.innerWidth - 80, e.clientX - musicDrag.dx)) + 'px';
      musicBox.style.top = Math.max(0, Math.min(window.innerHeight - 40, e.clientY - musicDrag.dy)) + 'px';
      musicBox.style.right = 'auto'; musicBox.style.bottom = 'auto';
    });
    window.addEventListener('pointerup', () => { musicDrag = null; });
    function musicExtractId(raw) {
      const m = String(raw || '').match(/(?:v=|youtu\.be\/|\/embed\/|\/shorts\/|^[A-Za-z0-9_-]{11}$)([A-Za-z0-9_-]{11})/);
      return m ? m[1] : null;
    }
    function musicApplyVolume() {
      const v = Number((box.querySelector('#st-music-vol') || {}).value || 60);
      try {
        musicFrame.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [v] }), '*');
      } catch (e) {}
    }
    box.querySelector('#st-music-play').onclick = () => {
      const id = musicExtractId((box.querySelector('#st-music-url') || {}).value);
      if (!id) { mod.status = 'Music: enter a YouTube URL or 11-char video ID.'; update(); return; }
      musicFrame.src = 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&loop=1&playlist=' + id + '&enablejsapi=1';
      musicBox.style.display = 'block';
      setTimeout(musicApplyVolume, 1200);
      mod.status = 'Music: playing.'; update();
    };
    box.querySelector('#st-music-stop').onclick = () => {
      musicFrame.src = 'about:blank';
      musicBox.style.display = 'none';
      mod.status = 'Music: stopped.'; update();
    };
    const musicVol = box.querySelector('#st-music-vol'), musicVolVal = box.querySelector('#st-music-vol-val');
    if (musicVol) {
      musicVol.value = typeof S.musicVol === 'number' ? S.musicVol : 60;
      musicVolVal.textContent = musicVol.value + '%';
      musicVol.oninput = () => {
        musicVolVal.textContent = musicVol.value + '%';
        S.musicVol = Number(musicVol.value); persist();
        musicApplyVolume();
      };
    }
    // ---- XP farmer (request packet harvested from XP Invoker 584874) ----
    // The game's own XP flow sends 42[38] (network.sendReqXP) when a reward is
    // due; this replays that request on an interval. Server decides the rest.
    let xpSent = 0, xpTick = 0;
    const xpCount = box.querySelector('#st-xp-count');
    stToggle('st-xp-farm', 'xpFarm', false, 'XP farmer');
    setInterval(() => {
      if (!S.xpFarm) return;
      xpTick++;
      const iv = Math.max(1, Math.min(60, Number((box.querySelector('#st-xp-interval') || {}).value) || 2));
      if (xpTick % iv !== 0) return;
      const ws = mod.currentSocket;
      if (!ws || ws.readyState !== 1) return;
      try {
        ws.send('42[38]');
        xpSent++;
        if (xpCount) xpCount.textContent = xpSent + ' req';
      } catch (e) {}
    }, 1000);
    // ---- custom game modes (preset packs over the gravity hook + physics actions) ----
    let chaosTimer = null, boostTimer = null, modeActive = 'classic';
    function stopModeTimers() {
      if (chaosTimer) { clearInterval(chaosTimer); chaosTimer = null; }
      if (boostTimer) { clearInterval(boostTimer); boostTimer = null; }
    }
    function setGameMode(name) {
      stopModeTimers();
      modeActive = name;
      const label = { classic: 'classic', zerog: 'space ball', moon: 'moon hop', heavy: 'sumo', chaos: 'gravity chaos', boost: 'boost mode' }[name] || name;
      if (name === 'zerog') applyGravity('0');
      else if (name === 'moon') applyGravity('50');
      else if (name === 'heavy') applyGravity('150');
      else if (name === 'chaos') {
        applyGravity('50');
        chaosTimer = setInterval(() => {
          const opts = ['0', '25', '50', '75', '100', '125', '150', '-50', '-100'];
          applyGravity(opts[Math.floor(Math.random() * opts.length)]);
        }, 12000);
      } else if (name === 'boost') {
        applyGravity('100');
        boostTimer = setInterval(() => { physBurst(); }, 15000);
      } else applyGravity('100');
      const st = box.querySelector('#st-mode-status');
      if (st) st.textContent = 'Game mode: ' + label + (name === 'chaos' ? ' — reshuffles gravity every 12 s' : name === 'boost' ? ' — burst every 15 s' : '');
      mod.status = 'Game mode: ' + label + '.'; update();
    }
    [['st-mode-classic', 'classic'], ['st-mode-zerog', 'zerog'], ['st-mode-moon', 'moon'],
     ['st-mode-heavy', 'heavy'], ['st-mode-chaos', 'chaos'], ['st-mode-boost', 'boost']].forEach(([id, name]) => {
      const b = box.querySelector('#' + id);
      if (b) b.onclick = () => setGameMode(name);
    });
    function flash(x, y) {
      const dot = document.createElement('div');
      Object.assign(dot.style,{position:'fixed',left:(x-14)+'px',top:(y-14)+'px',width:'24px',height:'24px',border:'3px solid #ffdb33',borderRadius:'50%',background:'#ffdd3340',pointerEvents:'none',zIndex:'2147483647'});
      document.body.appendChild(dot); setTimeout(() => dot.remove(), 1000);
    }
    box.querySelector('#st-cal').onclick = () => { mod.samples = []; mod.mode = 'cal'; mod.status = 'Click the CENTER of your disc; move diagonally, then click its center again.'; update(); };
    box.querySelector('#st-tp').onclick = () => { if (mod.samples.length !== 2) { mod.status = 'Calibrate first.'; update(); return; } mod.mode = 'tp'; mod.status = 'Click the desired destination on the game canvas.'; update(); };
    const pickBtn = box.querySelector('#st-pick');
    if (pickBtn) pickBtn.onclick = () => {
      if (mod.mode === 'pick') { mod.mode = ''; pickBtn.textContent = 'Pick coordinates: off'; mod.status = 'Pick off.'; update(); return; }
      if (mod.samples.length !== 2) { mod.status = 'Calibrate first.'; update(); return; }
      mod.mode = 'pick'; pickBtn.textContent = 'Pick coordinates: on';
      mod.status = 'Click anywhere on the game to read world coordinates.'; update();
    };
    window.addEventListener('pointerdown', e => {
      if (!mod.mode || box.contains(e.target)) return;
      if (mod.mode === 'pick') {
        mod.mode = '';
        const pbtn = box.querySelector('#st-pick'); if (pbtn) pbtn.textContent = 'Pick coordinates: off';
        if (mod.samples.length !== 2) { mod.status = 'Calibration unavailable — calibrate first.'; update(); return; }
        const [sa, sb] = mod.samples;
        const wx = sa.x + (e.clientX - sa.px) * (sb.x - sa.x) / (sb.px - sa.px);
        const wy = sa.y + (e.clientY - sa.py) * (sb.y - sa.y) / (sb.py - sa.py);
        box.querySelector('#st-x').value = Math.round(wx);
        box.querySelector('#st-y').value = Math.round(wy);
        mod.status = 'Picked ' + Math.round(wx) + ', ' + Math.round(wy) + ' — press Go to teleport.';
        update();
        return;
      }
      flash(e.clientX, e.clientY);
      // Bonk can place transparent DOM elements over its canvas, so accept
      // pointer events on any element outside the menu instead of requiring canvas.
      const s = mod.state;
      if (!s || performance.now() - s.at > 3000) { mod.status = 'Your player ID or active disc was not detected. Reload, rejoin, and start a round.'; update(); return; }
      if (mod.mode === 'cal') {
        mod.samples.push({ px:e.clientX, py:e.clientY, x:s.x, y:s.y });
        if (mod.samples.length === 1) mod.status = 'Move your disc diagonally, then click its center again.';
        else {
          const [a,b] = mod.samples;
          if (Math.abs(b.x-a.x) < 0.5 || Math.abs(b.y-a.y) < 0.5 || Math.abs(b.px-a.px) < 10 || Math.abs(b.py-a.py) < 10) {
            mod.samples=[]; mod.mode=''; mod.status='Calibration failed: move farther in BOTH directions and retry.';
          } else { mod.mode=''; mod.status='Calibrated. Press Teleport, then click a destination.'; }
        }
      } else {
        const [a,b] = mod.samples;
        const x = a.x + (e.clientX-a.px)*(b.x-a.x)/(b.px-a.px);
        const y = a.y + (e.clientY-a.py)*(b.y-a.y)/(b.py-a.py);
        if (mod.myId !== mod.hostId || mod.hostId === null) { mod.status='Only the room host can teleport.'; }
        else if (Number.isFinite(x) && Number.isFinite(y) && Math.abs(x)<1000 && Math.abs(y)<1000) { mod.pending={x,y,id:s.id}; mod.status='Queued; waiting for next physics step…'; pushTpHistory(x, y); }
        else mod.status='Invalid destination; recalibrate.';
        mod.mode='';
      }
      update();
    }, true);
    // ---- one-key panic: turn every behavioral module off at once ----
    function panicAll() {
      const offs = ['st-ai','st-bow','st-bow-auto','st-heavy','st-grapple','st-afk','st-trajectory','st-freejoin','st-ip-toggle','st-watch','st-autovote','st-typing','st-antispam','st-highlight','st-hud','st-fps','st-esp-lines','st-esp-rings','st-esp-names','st-hitbox','st-vectors','st-deathline','st-arrowpath','st-aimlearn','st-wheel','st-namerainbow','st-chatgpt','st-translate','st-typing-display','st-autorejoin','st-acc-capture'];
      let n = 0;
      for (const id of offs) {
        const el = box.querySelector('#' + id);
        if (el && /:\s*on\s*$/i.test(el.textContent)) { try { el.click(); n++; } catch (e) {} }
      }
      braking = false; brakeRelease();
      try { stopModeTimers(); modeActive = 'classic'; } catch (e) {}
      mod.status = 'All modules off' + (n ? ' (' + n + ' toggled).' : '.');
      update();
      return mod.status;
    }
    const allOffBtn = box.querySelector('#st-all-off');
    if (allOffBtn) allOffBtn.onclick = () => { panicAll(); };
    // ---- menu-level chat commands (/tp /zoom /off): swallowed from the WS send, never broadcast ----
    window.__stMenuCmd = { run: raw => {
      const parts = String(raw).trim().split(/\s+/);
      const c = (parts[0] || '').replace(/^\//, '').toLowerCase();
      const say = m => { if (window.__bonkMenuAi && typeof window.__bonkMenuAi.say === 'function') window.__bonkMenuAi.say(m); else { mod.status = m; update(); } };
      if (c === 'tp') {
        const x = Number(parts[1]), y = Number(parts[2]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) { say('usage: /tp <x> <y>'); return; }
        box.querySelector('#st-x').value = x; box.querySelector('#st-y').value = y;
        box.querySelector('#st-coord-go').click();
        say(mod.status || 'teleport queued');
      } else if (c === 'zoom') {
        let z = Math.round(Number(parts[1]));
        if (!Number.isFinite(z)) { say('usage: /zoom 50-200'); return; }
        z = Math.max(50, Math.min(200, z));
        applyZoom(z); say('zoom ' + z + '%');
      } else if (c === 'off') {
        say(panicAll());
      } else if (c === 'rainbow') {
        const btn = box.querySelector('#st-namerainbow');
        if (btn) { btn.click(); say('rainbow name ' + (S.nameRainbow ? 'on' : 'off')); } else say('rainbow toggle missing');
      } else if (c === 'color') {
        const r = Number(parts[1]), g = Number(parts[2]), b = Number(parts[3]);
        if (![r, g, b].every(v => Number.isFinite(v) && v >= 0 && v <= 255)) { say('usage: /color <r> <g> <b> (0-255)'); return; }
        rememberStyle();
        applyNameStyle([Math.round(r), Math.round(g), Math.round(b)], true);
        say('name color set (experimental)');
      } else if (c === 'gravity') {
        if (applyGravity(parts[1])) say('gravity ' + parts[1] + '%');
      } else if (c === 'freeze') {
        if (physFreeze()) say('freeze queued');
      } else if (c === 'burst') {
        if (physBurst()) say('burst queued');
      } else if (c === 'wheel') {
        const btn = box.querySelector('#st-wheel');
        if (btn) { btn.click(); say('quick wheel ' + (S.wheelOn ? 'on' : 'off')); } else say('wheel toggle missing');
      } else if (c === 'learn') {
        say('aim learning: ' + mod.aimLearn.shots + ' shots, ' + mod.aimLearn.hits + ' hits, bias buckets: ' + Object.keys(mod.aimLearn.bias).length);
      } else if (c === 'mode') {
        const m = (parts[1] || '').toLowerCase();
        const valid = { classic: 1, zerog: 1, space: 1, moon: 1, heavy: 1, sumo: 1, chaos: 1, boost: 1 };
        const key = m === 'space' ? 'zerog' : m === 'sumo' ? 'heavy' : m;
        if (valid[m]) {
          setGameMode(key);
          say('game mode: ' + (key === 'zerog' ? 'space ball' : key === 'heavy' ? 'sumo' : key));
        } else say('modes: /mode classic · zerog · moon · heavy · chaos · boost');
      } else if (c === 'ai') {
        const arg = (parts[1] || '').toLowerCase();
        if (arg === 'on' || arg === 'off') {
          if ((arg === 'on') !== !!S.chatGptOn) { const b = box.querySelector('#st-chatgpt'); if (b) b.click(); }
        } else if (arg) {
          ai.trigger = arg;
          if (box.querySelector('#st-chatgpt-trigger')) box.querySelector('#st-chatgpt-trigger').value = arg;
        }
        say('AI assistant ' + (S.chatGptOn ? 'on' : 'off') + ', trigger "' + ai.trigger + '"');
      } else if (c === 'key') {
        const k = parts[1];
        if (k) {
          ai.key = k;
          try { localStorage.setItem('stAiKey', k); } catch (e) {}
          if (box.querySelector('#st-chatgpt-key')) box.querySelector('#st-chatgpt-key').value = k;
          say('AI key updated');
        } else say('AI key is ' + (ai.key ? 'set' : 'empty') + ' — use /key <key>');
      } else if (c === 'aimodel') {
        const m = parts[1];
        if (m) {
          ai.model = m; S.aiModel = m; persist();
          if (box.querySelector('#st-chatgpt-model')) box.querySelector('#st-chatgpt-model').value = m;
          say('AI model set to ' + m);
        } else say('AI model: ' + ai.model);
      } else if (c === 'xp') {
        const arg = (parts[1] || '').toLowerCase();
        if (arg === 'on' || arg === 'off') {
          if ((arg === 'on') !== !!S.xpFarm) { const b = box.querySelector('#st-xp-farm'); if (b) b.click(); }
          say('XP farmer ' + (S.xpFarm ? 'on' : 'off'));
        } else say('XP farmer ' + (S.xpFarm ? 'on' : 'off') + ' — /xp on|off');
      } else {
        say('menu: /tp <x> <y> · /zoom 50-200 · /off · /rainbow · /color r g b · /gravity pct · /freeze · /burst · /wheel · /learn · /mode <name> · /xp · /ai · /key · /aimodel');
      }
    } };
    (window.__stBridgeEx = window.__stBridgeEx || {}).box = box;
  }

  window.__stBridge = {
    get mod() { try { return mod; } catch (_) { return null; } },
    get box() { var ex = window.__stBridgeEx; return (ex && ex.box) || null; },
    update: (typeof update === 'function' ? function () { update(); } : null),
    say: null,
    getGameWorld: function () { var ex = window.__stBridgeEx; return ex && ex.gw ? ex.gw() : null; },
    getEnts: function () { var ex = window.__stBridgeEx; return ex && ex.ents ? ex.ents() : null; },
    getPlatforms: function () { var ex = window.__stBridgeEx; return ex && ex.plats ? ex.plats() : []; },
    bot: (typeof bot !== 'undefined' ? bot : null),
  };

  mount(); })();

/*
Bonk.io AI Control (Trajectory Bot), version 2.6.0
Source: https://greasyfork.org/en/scripts/585346-bonk-io-ai-control-trajectory-bot
Greasy Fork author: GreninjaOP. Original source metadata author: you.

The original component is MIT licensed. Modified to expose the command handler to this menu.

MIT License

Copyright (c) the contributors to Bonk.io AI Control

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

if (window.top !== window.self) {
// ==UserScript==
// @name         Bonk.io AI Control (Trajectory Bot)
// @namespace    bonk-ai-control
// @version      2.6.0
// @description  Trajectory-prediction bot for bonk.io (inspired by Bluemax666/Bonk). Type /bot on and /bot off in chat. Predicts the object's path with drawn trajectory arrows, moves your player to always hit it, and refuses to fall off the platform.
// @author       you
// @icon         https://bonk.io/graphics/tt/favicon-32x32.png
// @match        https://bonk.io/*
// @match        https://bonk.io/gameframe-release.html
// @run-at       document-start
// @grant        none
// @license      MIT
// @downloadURL https://update.greasyfork.org/scripts/585346/Bonkio%20AI%20Control%20%28Trajectory%20Bot%29.user.js
// @updateURL https://update.greasyfork.org/scripts/585346/Bonkio%20AI%20Control%20%28Trajectory%20Bot%29.meta.js
// ==/UserScript==

(function () {
    'use strict';

    // Inject into the game iframe (same technique as Triton's Arrow Trajectory)
    function injector(func) {
        if (window.location.hostname === "bonk.io" && window.location.pathname !== "/gameframe-release.html") {
            const waitForFrame = setInterval(() => {
                const frame = document.getElementById("maingameframe");
                if (frame && frame.contentWindow && frame.contentDocument) {
                    const script = document.createElement("script");
                    script.textContent = `(${func.toString()})();`;
                    frame.contentDocument.head.appendChild(script);
                    clearInterval(waitForFrame);
                }
            }, 500);
        } else {
            func();
        }
    }

    injector(function () {
        const scope = window;
        if (scope.__bonkAiControlLoaded) return;
        scope.__bonkAiControlLoaded = true;

        /* ================================================================ */
        /* CONSTANTS & STATE                                                */
        /* ================================================================ */

        const BASE_RADIUS_PPM = 19.709589041095892; // disc radius in px at default zoom
        const STEP = 1 / 30;                        // bonk physics tick
        const HORIZON = 90;                         // predict 3 seconds ahead

        const KEYSETS = {
            arrows: { left: [37, "ArrowLeft"], right: [39, "ArrowRight"], up: [38, "ArrowUp"], down: [40, "ArrowDown"], heavy: [88, "KeyX"] },
            wasd:   { left: [65, "KeyA"],      right: [68, "KeyD"],       up: [87, "KeyW"],    down: [83, "KeyS"],      heavy: [88, "KeyX"] }
        };

        const COLORS = {
            objPath: 0xFF00FF,   // magenta: predicted object path
            mePath:  0x00DCFF,   // cyan: my ballistic path (no input)
            goPath:  0xFF4040,   // red: my path while thrusting toward the aim
            meVel:   0x00FF60,   // green arrow: my velocity
            objVel:  0xFFE000,   // yellow arrow: object velocity
            aim:     0xE6B400,   // gold: aim point
            danger:  0xFF3030,   // red: fall-danger marker
            plat:    0x00FF78    // green: detected platform surfaces (debug)
        };

        const STRATEGIES = {
            safe: {
                edgeMarginR: 3.5, edgeMarginRatio: 0.16, maxMarginRatio: 0.45, brakeFactor: 0.6,
                proactivePlayers: false, playerMarginR: 3.5, objectMarginR: 3,
                allowObjectGap: false, allowPlayerGap: false,
                ramHorizon: 0.65, ramClosing: 90, ramClosestR: 2.2, counterDriveR: 0, braceTime: 0.4
            },
            balanced: {
                edgeMarginR: 2.75, edgeMarginRatio: 0.12, maxMarginRatio: 0.42, brakeFactor: 0.75,
                proactivePlayers: true, playerMarginR: 3, objectMarginR: 1.8,
                // cross-platform engagement: with false the bot rejected every
                // opponent standing on another platform and never fought
                allowObjectGap: true, allowPlayerGap: true,
                ramHorizon: 0.8, ramClosing: 75, ramClosestR: 2.35, counterDriveR: 2.25, braceTime: 0.48
            },
            aggressive: {
                edgeMarginR: 1.75, edgeMarginRatio: 0.08, maxMarginRatio: 0.35, brakeFactor: 1,
                proactivePlayers: true, playerMarginR: 1.5, objectMarginR: 1.25,
                allowObjectGap: true, allowPlayerGap: true,
                ramHorizon: 1, ramClosing: 55, ramClosestR: 2.6, counterDriveR: 3.5, braceTime: 0.62
            }
        };

        const bot = {
            enabled: false,
            debug: false,
            mode: 'auto',            // 'auto' | 'ball' | 'player'
            strategy: 'balanced',    // 'aggressive' | 'balanced' | 'safe'
            showOthers: false,       // draw trajectory/velocity arrows for other players
            keys: 'arrows',
            pressed: {},
            wasInRound: false,
            roundStartAt: 0,
            map: null,               // parsed map physics (real death/bounce attributes)
            mapAligned: false,
            mapTransform: null,

            // physics, in px/s and px/s^2 (world px inside gameWorld)
            gravity: 350,            // seeded, auto-calibrated from the object's fall
            gravitySamples: [],
            accelX: 300,             // our thrust, auto-calibrated while driving
            accelSamples: [],
            restitution: 0.75,       // fallback bounciness for surfaces without map data
            restSamples: []
        };

        let myUserName = null;
        let myPlayerContainer = null;
        let gameWorld = null;         // disc/entity layer (working coordinates)
        window.__stBridgeEx = window.__stBridgeEx || {};
        window.__stBridgeEx.gw = function () { return gameWorld; };
        window.__stBridgeEx.nameOf = function () { return myUserName; };
        window.__stBridgeEx.setName = function (n) { if (n) myUserName = String(n); };
        window.__stBridgeEx.states = function () { return { name: myUserName, mc: !!myPlayerContainer, gw: !!gameWorld }; };
        window.__stBridgeEx.probe = function () {
            try {
                var st = (window.__bonkPower && window.__bonkPower.getState) ? window.__bonkPower.getState() : null;
                var discs = st && st.discs;
                var keys = discs ? Object.keys(discs).slice(0, 12) : null;
                return { myId: (window.__soloTeleport || {}).myId, discKeys: keys,
                         discLen: discs && typeof discs.length === 'number' ? discs.length : null,
                         me: (window.__bonkPower && window.__bonkPower.getMe) ? window.__bonkPower.getMe() : null };
            } catch (e) { return { err: String(e && e.message || e) }; }
        };
        let sceneRoot = null;         // parent containing round + disc layers
        let arcGraphics = null;
        let currentPPM = BASE_RADIUS_PPM;
        let pixiObjectId = 0;
        let frameCount = 0;
        let lastThink = 0;
        let lastScanTime = 0;

        // entity tracker: pixi child id -> record
        const ents = new Map();
        window.__stBridgeEx = window.__stBridgeEx || {};
        window.__stBridgeEx.ents = function () { try { return ents; } catch (_) { return null; } };

        // debug/draw data produced by think()
        const dbg = { objPath: null, mePath: null, goPath: null, aim: null, danger: false, target: null };

        const log = (m) => { try { console.log('%c[AI Control] ' + m, 'color:#e6b400'); } catch (e) {} };
        const rejectedMapStrings = new Set();
        let lastExposedMap = null;

        /* ================================================================ */
        /* WEBSOCKET HOOK — /bot swallow + username capture                 */
        /* ================================================================ */

        function captureMapsFromPayload(value, key, seen, depth) {
            if (value == null || depth > 8) return;
            if (typeof value === 'string') {
                // Some Bonk protocol versions put the encoded map directly in
                // an event array, so it has no property name at all.
                const mapKey = key === 'm' || key === 'map' || key === 'leveldata' || key === 'levelData';
                if (value.length > 40 && (mapKey || /^[A-Za-z0-9+_$-]+$/.test(value))) {
                    const signature = value.length + ':' + value.slice(0, 24);
                    if (!rejectedMapStrings.has(signature) && !setMapFromAny(value, true)) {
                        if (rejectedMapStrings.size > 80) rejectedMapStrings.clear();
                        rejectedMapStrings.add(signature);
                    }
                }
                return;
            }
            if (typeof value !== 'object') return;
            seen = seen || new Set();
            if (seen.has(value)) return;
            seen.add(value);
            if (value.physics && value.physics.shapes && value.physics.fixtures && value.physics.bodies) {
                setMapFromAny(value);
                return;
            }
            if (Array.isArray(value)) {
                for (let i = 0; i < value.length; i++) captureMapsFromPayload(value[i], '', seen, depth + 1);
                return;
            }
            // Protocol versions have moved the map between m, map and gs.map.
            // Walk the complete packet so this does not depend on event indexes.
            for (const k of Object.keys(value)) captureMapsFromPayload(value[k], k, seen, depth + 1);
        }

        function captureSocketPacket(data) {
            if (typeof data !== 'string' || data.indexOf('42[') !== 0) return;
            try { captureMapsFromPayload(JSON.parse(data.slice(2)), '', null, 0); } catch (e) { }
        }

        function syncExposedMap() {
            const exposed = (scope.kklee && scope.kklee.mapObject) || scope.__bonkAiMapObject;
            if (exposed && exposed !== lastExposedMap) {
                lastExposedMap = exposed;
                setMapFromAny(exposed);
            }
        }

        // Match kklee's supported integration: when Bonk's code injector is
        // installed, expose each map immediately after the game creates it.
        scope.__bonkAiSetMap = function (map) { lastExposedMap = map; setMapFromAny(map); };
        if (!scope.bonkCodeInjectors) scope.bonkCodeInjectors = [];
        if (!scope.bonkCodeInjectors.some(fn => fn && fn.__bonkAiMapHook)) {
            const mapHook = function (bonkCode) {
                try {
                    const hit = bonkCode.match(/rxid:.{3}\[\d+\]/);
                    if (!hit) return bonkCode;
                    const mapObjectName = hit[0].split(':')[1];
                    const escaped = mapObjectName.replace(/([.?*+^$[\]\\(){}|-])/g, '\\$1');
                    return bonkCode.replace(
                        new RegExp('(' + escaped + '=[^;]+;)', 'g'),
                        '$1window.__bonkAiMapObject=' + mapObjectName + ';if(window.__bonkAiSetMap)window.__bonkAiSetMap(' + mapObjectName + ');'
                    );
                } catch (e) { return bonkCode; }
            };
            mapHook.__bonkAiMapHook = true;
            scope.bonkCodeInjectors.push(mapHook);
        }

        // polling mirror: learn username + keep local commands off the wire
        try {
            const pXO = scope.XMLHttpRequest.prototype.open, pXS = scope.XMLHttpRequest.prototype.send;
            scope.XMLHttpRequest.prototype.open = function (mm, uu) {
                try { if (typeof uu === 'string' && uu.indexOf('socket.io') !== -1) this.__bonkAiPoll = true; } catch (e) {}
                return pXO.apply(this, arguments);
            };
            scope.XMLHttpRequest.prototype.send = function (body) {
                if (this.__bonkAiPoll && typeof body === 'string' && body.slice(0, 2) === '42') {
                    try {
                        const j = JSON.parse(body.slice(2));
                        if (j[0] === 12 || j[0] === 13) {
                            const info = j[1] || {};
                            myUserName = info.userName || info.guestName || myUserName;
                            if (myUserName) log('username (poll): ' + myUserName);
                        }
                        if (j[0] === 10) {
                            const msg = j[1];
                            const tt = msg && typeof msg.message === 'string' ? msg.message.trim() : '';
                            if (/^\/bot\b/i.test(tt)) { handleCommand(tt); return; }
                            if (/^\/(tp|zoom|off)\b/i.test(tt)) { handleCommand(tt); return; }
                        }
                    } catch (e) {}
                }
                return pXS.apply(this, arguments);
            };
        } catch (e) {}
        const originalSend = scope.WebSocket.prototype.send;
        scope.WebSocket.prototype.send = function (args) {
            if (typeof args === "string") {
                try {
                    // learn our username from create-room / join-room packets
                    if (args.startsWith('42[12,') || args.startsWith('42[13,')) {
                        const json = JSON.parse(args.substring(2));
                        const info = json[1] || {};
                        myUserName = info.userName || info.guestName || myUserName;
                        if (myUserName) log('username: ' + myUserName);
                    }
                    // handle /bot and menu commands locally, never broadcast them
                    if (args.startsWith('42[10,')) {
                        const msg = JSON.parse(args.substring(2))[1];
                        if (msg && typeof msg.message === 'string' && /^\/bot\b/i.test(msg.message.trim())) {
                            handleCommand(msg.message.trim());
                            return;
                        }
                        if (msg && typeof msg.message === 'string' && /^\/(tp|zoom|off|rainbow|color|gravity|freeze|burst|wheel|learn|ai|key|aimodel|mode|xp)\b/i.test(msg.message.trim())) {
                            if (window.__stMenuCmd) window.__stMenuCmd.run(msg.message.trim());
                            return;
                        }
                        if (msg && typeof msg.message === 'string' && typeof window.__stPreChat === 'function' && window.__stPreChat(msg.message.trim()) === true) {
                            return; // consumed locally (e.g. AI assistant trigger)
                        }
                    }
                } catch (e) { }
                captureSocketPacket(args);
            }
            return originalSend.apply(this, arguments);
        };

        // incoming: the map also arrives from the host (join / start / switch)
        const RealWS = scope.WebSocket;
        scope.WebSocket = function (url, protos) {
            const ws = protos !== undefined ? new RealWS(url, protos) : new RealWS(url);
            ws.addEventListener('message', function (ev) {
                captureSocketPacket(ev.data);
            });
            return ws;
        };
        scope.WebSocket.prototype = RealWS.prototype;
        // Preserve WebSocket.OPEN/CLOSED and any browser-specific static fields.
        try { Object.setPrototypeOf(scope.WebSocket, RealWS); } catch (e) { }
        for (const k of Object.getOwnPropertyNames(RealWS)) {
            if (k === 'prototype' || k === 'name' || k === 'length') continue;
            try { Object.defineProperty(scope.WebSocket, k, Object.getOwnPropertyDescriptor(RealWS, k)); } catch (e) { }
        }

        /* ================================================================ */
        /* PIXI HOOK — find my disc, the world container, and the scale     */
        /* ================================================================ */

        function resolveUserName() {
            if (myUserName) return;
            try {
                const topBar = document.getElementById("pretty_top_name");
                if (topBar && topBar.textContent.trim()) myUserName = topBar.textContent.trim();
            } catch (e) { }
        }

        function hookPixi() {
            const originalDrawCircle = scope.PIXI.Graphics.prototype.drawCircle;
            scope.PIXI.Graphics.prototype.drawCircle = function (...args) {
                const radius = args[2];
                const parent = this.parent;
                try { window.__dc = (window.__dc || 0) + 1; } catch (e) {}
                setTimeout(() => {
                    try { window.__dcLast = { hasParent: !!parent, visible: !!(parent && parent.visible), radius: radius }; } catch (e) {}
                    if (!parent || !parent.visible) return;
                    if (parent._bonkId === undefined) parent._bonkId = pixiObjectId++;

                    let foundName = null;
                    if (parent.children) {
                        for (let i = 0; i < parent.children.length; i++) {
                            const c = parent.children[i];
                            if (c && c._text) { foundName = c._text; break; }
                            if (c && typeof c.text === 'string' && c.text) { foundName = c.text; break; }
                        }
                    }
                    try { window.__dcLast.foundName = foundName; window.__dcLast.myName = myUserName; } catch (e) {}
                    if (!foundName) return;
                    resolveUserName();
                    const tbName = (window.topNameEl && window.topNameEl.textContent || '').trim();
                    const nameHit = (myUserName && foundName.trim() === myUserName.trim())
                        || (tbName && foundName.trim() === tbName);
                    if (nameHit) {
                        try { window.__dcLast.match = true; } catch (e) {}
                        myPlayerContainer = parent;
                        const nextWorld = parent.parent || null;
                        const nextSceneRoot = (nextWorld && nextWorld.parent) || nextWorld;
                        if (gameWorld !== nextWorld || sceneRoot !== nextSceneRoot) {
                            gameWorld = nextWorld;
                            sceneRoot = nextSceneRoot;
                            bot.mapTransform = null;
                            bot.mapAligned = false;
                        }
                        if (radius > 5 && radius < 60) currentPPM = radius;
                    }
                }, 0);
                return originalDrawCircle.apply(this, args);
            };
        }

        /* ================================================================ */
        /* MAP DATA — exact per-fixture attributes (death, bounciness)      */
        /* Maps arrive over the socket LZString-encoded; decode them with   */
        /* bonk's own format (see DemystifyBonk/MAPFORMAT.md).              */
        /* ================================================================ */

        // LZString decompressFromEncodedURIComponent (pieroxy/lz-string, MIT)
        const lzDecompressUri = (function () {
            const key = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$';
            const baseVal = {};
            for (let i = 0; i < key.length; i++) baseVal[key.charAt(i)] = i;
            const f = String.fromCharCode;
            function _decompress(length, resetValue, getNextValue) {
                const dictionary = [0, 1, 2];
                let enlargeIn = 4, dictSize = 4, numBits = 3, entry = '', w, c;
                const result = [];
                const data = { val: getNextValue(0), position: resetValue, index: 1 };
                function readBits(n) {
                    let bits = 0, power = 1;
                    const maxpower = Math.pow(2, n);
                    while (power !== maxpower) {
                        const resb = data.val & data.position;
                        data.position >>= 1;
                        if (data.position === 0) { data.position = resetValue; data.val = getNextValue(data.index++); }
                        bits |= (resb > 0 ? 1 : 0) * power;
                        power <<= 1;
                    }
                    return bits;
                }
                switch (readBits(2)) {
                    case 0: c = f(readBits(8)); break;
                    case 1: c = f(readBits(16)); break;
                    case 2: return '';
                }
                dictionary[3] = c; w = c; result.push(c);
                while (true) {
                    if (data.index > length) return '';
                    c = readBits(numBits);
                    switch (c) {
                        case 0: dictionary[dictSize++] = f(readBits(8)); c = dictSize - 1; enlargeIn--; break;
                        case 1: dictionary[dictSize++] = f(readBits(16)); c = dictSize - 1; enlargeIn--; break;
                        case 2: return result.join('');
                    }
                    if (enlargeIn === 0) { enlargeIn = Math.pow(2, numBits); numBits++; }
                    if (dictionary[c]) entry = dictionary[c];
                    else if (c === dictSize) entry = w + w.charAt(0);
                    else return null;
                    result.push(entry);
                    dictionary[dictSize++] = w + entry.charAt(0);
                    enlargeIn--;
                    if (enlargeIn === 0) { enlargeIn = Math.pow(2, numBits); numBits++; }
                    w = entry;
                }
            }
            return function (input) {
                if (!input) return '';
                input = input.replace(/ /g, '+');
                return _decompress(input.length, 32, (i) => baseVal[input.charAt(i)]);
            };
        })();

        // big-endian byte reader over bonk's base64 payload (flash ByteArray style)
        function ByteReader(b64) {
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const dv = new DataView(bytes.buffer);
            let o = 0;
            return {
                readShort: () => { const v = dv.getInt16(o); o += 2; return v; },
                readInt: () => { const v = dv.getInt32(o); o += 4; return v; },
                readUint: () => { const v = dv.getUint32(o); o += 4; return v; },
                readFloat: () => { const v = dv.getFloat32(o); o += 4; return v; },
                readDouble: () => { const v = dv.getFloat64(o); o += 8; return v; },
                readBoolean: () => bytes[o++] !== 0,
                readUTF: () => {
                    const len = dv.getUint16(o); o += 2;
                    const s = new TextDecoder().decode(bytes.subarray(o, o + len)); o += len;
                    return s;
                }
            };
        }

        // decode an encoded map string down to the physics we care about
        function decodeMapString(encoded) {
            const b64 = lzDecompressUri(encoded);
            if (!b64) return null;
            const r = ByteReader(b64);
            const map = { physics: { shapes: [], fixtures: [], bodies: [], ppm: 12 }, m: { n: '?' } };
            map.v = r.readShort();
            if (map.v > 50) return null; // sanity: format changed
            r.readBoolean(); r.readBoolean();                              // s.re, s.nc
            if (map.v >= 3) r.readShort();                                 // s.pq
            if (map.v >= 4 && map.v <= 12) r.readShort();                  // s.gd
            else if (map.v >= 13) r.readFloat();
            if (map.v >= 9) r.readBoolean();                               // s.fl
            r.readUTF(); r.readUTF(); r.readUint(); r.readShort();         // rxn, rxa, rxid, rxdb
            map.m.n = r.readUTF(); r.readUTF();                            // name, author
            if (map.v >= 10) { r.readUint(); r.readUint(); }               // vu, vd
            if (map.v >= 4) { const n = r.readShort(); for (let i = 0; i < n; i++) r.readUTF(); } // cr
            if (map.v >= 5) { r.readUTF(); r.readInt(); }                  // mo, dbid
            if (map.v >= 7) r.readBoolean();                               // pub
            if (map.v >= 8) r.readInt();                                   // dbv
            map.physics.ppm = r.readShort();
            const broN = r.readShort();
            for (let i = 0; i < broN; i++) r.readShort();
            const shapeN = r.readShort();
            for (let i = 0; i < shapeN; i++) {
                const t = r.readShort();
                if (t === 1) map.physics.shapes[i] = { type: 'bx', w: r.readDouble(), h: r.readDouble(), c: [r.readDouble(), r.readDouble()], a: r.readDouble(), sk: r.readBoolean() };
                else if (t === 2) map.physics.shapes[i] = { type: 'ci', r: r.readDouble(), c: [r.readDouble(), r.readDouble()], sk: r.readBoolean() };
                else if (t === 3) {
                    const s = { type: 'po', s: r.readDouble(), a: r.readDouble(), c: [r.readDouble(), r.readDouble()], v: [] };
                    const pn = r.readShort();
                    for (let p = 0; p < pn; p++) s.v.push([r.readDouble(), r.readDouble()]);
                    map.physics.shapes[i] = s;
                }
            }
            const MAXD = Number.MAX_VALUE;
            const fixN = r.readShort();
            for (let i = 0; i < fixN; i++) {
                const fx = { sh: r.readShort(), n: r.readUTF() };
                fx.fr = r.readDouble(); if (fx.fr === MAXD) fx.fr = null;
                const fpv = r.readShort(); fx.fp = fpv === 0 ? null : fpv === 2;
                fx.re = r.readDouble(); if (fx.re === MAXD) fx.re = null;
                fx.de = r.readDouble(); if (fx.de === MAXD) fx.de = null;
                fx.f = r.readUint();
                fx.d = r.readBoolean();
                fx.np = r.readBoolean();
                if (map.v >= 11) fx.ng = r.readBoolean();
                if (map.v >= 12) fx.ig = r.readBoolean();
                map.physics.fixtures[i] = fx;
            }
            const bodyN = r.readShort();
            for (let i = 0; i < bodyN; i++) {
                const b = { type: r.readUTF(), n: r.readUTF(), p: [r.readDouble(), r.readDouble()], a: r.readDouble(), fric: r.readDouble(), fricp: r.readBoolean(), re: r.readDouble(), de: r.readDouble(), fx: [] };
                r.readDouble(); r.readDouble();                            // lv
                r.readDouble(); r.readDouble(); r.readDouble();            // av, ld, ad
                r.readBoolean(); r.readBoolean();                          // fr, bu
                r.readDouble(); r.readDouble(); r.readDouble(); r.readBoolean(); // cf
                r.readShort();                                             // f_c
                r.readBoolean(); r.readBoolean(); r.readBoolean(); r.readBoolean(); // f_1..f_4
                if (map.v >= 2) r.readBoolean();                           // f_p
                if (map.v >= 14) {
                    const forceZoneOn = r.readBoolean();                    // fz.on
                    if (forceZoneOn) {
                        r.readDouble(); r.readDouble();                     // fz.x, fz.y
                        r.readBoolean(); r.readBoolean(); r.readBoolean();   // affect discs/platforms/arrows
                        if (map.v >= 15) { r.readShort(); r.readDouble(); }  // fz.t, fz.cf
                    }
                }
                const fn = r.readShort();
                for (let j = 0; j < fn; j++) b.fx.push(r.readShort());
                map.physics.bodies[i] = b;
            }
            return map; // spawns/capZones/joints not needed
        }

        // flatten map physics into rects in MAP UNITS with real attributes
        function buildMapRects(map) {
            const ph = map.physics || {};
            const shapes = ph.shapes || [], fixtures = ph.fixtures || [], bodies = ph.bodies || [];
            const statics = [], movers = [];
            for (const body of bodies) {
                if (!body) continue;
                // kklee documents body properties under `s`; older decoded map
                // objects and this script's byte decoder expose them directly.
                const bs = body.s || body;
                const bp = body.p || [0, 0], ba = body.a || 0;
                const cosA = Math.cos(ba), sinA = Math.sin(ba);
                for (const fi of (body.fx || [])) {
                    const f = fixtures[fi];
                    if (!f || f.np) continue;
                    const sh = shapes[f.sh];
                    if (!sh) continue;
                    const t = sh.type || sh.stype;
                    const scr = sh.c ? (Array.isArray(sh.c) ? sh.c : [sh.c.x || 0, sh.c.y || 0]) : [0, 0];
                    const rcx = scr[0] * cosA - scr[1] * sinA, rcy = scr[0] * sinA + scr[1] * cosA;
                    let hw, hh, ex = 0, ey = 0;
                    if (t === 'bx') {
                        const ang = ba + (sh.a || 0), c2 = Math.cos(ang), s2 = Math.sin(ang);
                        hw = Math.abs(sh.w / 2 * c2) + Math.abs(sh.h / 2 * s2);
                        hh = Math.abs(sh.w / 2 * s2) + Math.abs(sh.h / 2 * c2);
                    } else if (t === 'ci') { hw = hh = sh.r; }
                    else if (t === 'po') {
                        const s = sh.s || 1, ang = ba + (sh.a || 0), c2 = Math.cos(ang), s2 = Math.sin(ang);
                        let x0 = 1e18, x1 = -1e18, y0 = 1e18, y1 = -1e18;
                        for (const v of (sh.v || [])) {
                            const rx = v[0] * s * c2 - v[1] * s * s2, ry = v[0] * s * s2 + v[1] * s * c2;
                            x0 = Math.min(x0, rx); x1 = Math.max(x1, rx);
                            y0 = Math.min(y0, ry); y1 = Math.max(y1, ry);
                        }
                        if (x1 < x0) continue;
                        hw = (x1 - x0) / 2; hh = (y1 - y0) / 2; ex = (x0 + x1) / 2; ey = (y0 + y1) / 2;
                    } else continue;
                    const cx = bp[0] + rcx + ex, cy = bp[1] + rcy + ey;
                    const re = (f.re != null) ? f.re : (bs.re != null ? bs.re : null);
                    const rect = { x0: cx - hw, x1: cx + hw, y0: cy - hh, y1: cy + hh, deadly: !!f.d, re };
                    if ((bs.type || 's') === 's') statics.push(rect);
                    else movers.push({ w: hw * 2, h: hh * 2, deadly: !!f.d, re });
                }
            }
            return { statics, movers };
        }

        function setMapFromAny(m, quiet) {
            try {
                let map = null;
                if (typeof m === 'string' && m.length > 20) map = decodeMapString(m);
                else if (m && m.physics) map = m;
                if (!map || !map.physics) return false;
                const rects = buildMapRects(map);
                if (!rects.statics.length && !rects.movers.length) return false;
                const fingerprint = [
                    (map.m && map.m.n) || '?',
                    map.physics.shapes && map.physics.shapes.length,
                    map.physics.fixtures && map.physics.fixtures.length,
                    map.physics.bodies && map.physics.bodies.length
                ].join('|');
                if (bot.map && bot.map.fingerprint === fingerprint) return true;
                bot.map = { name: (map.m && map.m.n) || '?', statics: rects.statics, movers: rects.movers, ppm: map.physics.ppm || 12 };
                bot.map.fingerprint = fingerprint;
                bot.mapTransform = null;
                bot.mapAligned = false;
                const deadlyN = rects.statics.filter(r => r.deadly).length;
                log('map "' + bot.map.name + '" parsed: ' + rects.statics.length + ' static fixture(s), '
                    + rects.movers.length + ' moving, ' + deadlyN + ' death');
                return true;
            } catch (e) {
                if (!quiet) log('map decode failed (' + e.message + ') — falling back to visual geometry');
                return false;
            }
        }

        // Solve world = a * map + b by matching compatible fixture sizes and
        // scoring their positions. Rank-pairing by width breaks as soon as a
        // map contains repeated platforms or decorative/no-physics shapes.
        function solveMapTransform(mapRects, pixiRects) {
            const area = r => (r.x1 - r.x0) * (r.y1 - r.y0);
            const ms = mapRects.filter(r => r.x1 > r.x0 && r.y1 > r.y0).sort((a, b) => area(b) - area(a)).slice(0, 24);
            const ps = pixiRects.filter(r => r.x1 > r.x0 && r.y1 > r.y0).sort((a, b) => area(b) - area(a)).slice(0, 24);
            if (!ms.length || !ps.length) return null;

            function score(tf) {
                let matched = 0, error = 0;
                const used = new Set();
                for (const m of ms) {
                    const x0 = m.x0 * tf.a + tf.bx, x1 = m.x1 * tf.a + tf.bx;
                    const y0 = m.y0 * tf.a + tf.by, y1 = m.y1 * tf.a + tf.by;
                    const w = x1 - x0, h = y1 - y0;
                    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
                    let best = -1, bestErr = 1e18;
                    for (let i = 0; i < ps.length; i++) {
                        if (used.has(i)) continue;
                        const p = ps[i], pw = p.x1 - p.x0, ph = p.y1 - p.y0;
                        const sizeErr = Math.abs(pw - w) / Math.max(w, 8) + Math.abs(ph - h) / Math.max(h, 8);
                        const posErr = Math.hypot((p.x0 + p.x1) / 2 - cx, (p.y0 + p.y1) / 2 - cy) / Math.max(20, Math.hypot(w, h));
                        const total = sizeErr * 2 + posErr;
                        if (sizeErr < 0.35 && posErr < 0.3 && total < bestErr) { best = i; bestErr = total; }
                    }
                    if (best >= 0) { used.add(best); matched++; error += bestErr; }
                }
                return { matched, error };
            }

            let best = null;
            for (const m of ms) {
                const mw = m.x1 - m.x0, mh = m.y1 - m.y0;
                for (const p of ps) {
                    const pw = p.x1 - p.x0, ph = p.y1 - p.y0;
                    const sw = pw / mw, sh = ph / mh;
                    if (!(sw > 0.02 && sw < 50 && sh > 0.02 && sh < 50)) continue;
                    if (Math.abs(sw - sh) / Math.max(sw, sh) > 0.22) continue;
                    const a = (sw + sh) / 2;
                    const tf = {
                        a,
                        bx: (p.x0 + p.x1) / 2 - a * (m.x0 + m.x1) / 2,
                        by: (p.y0 + p.y1) / 2 - a * (m.y0 + m.y1) / 2
                    };
                    const result = score(tf);
                    if (!best || result.matched > best.matched || (result.matched === best.matched && result.error < best.error)) {
                        best = { ...tf, ...result };
                    }
                }
            }
            const possible = Math.min(ms.length, ps.length);
            const required = possible === 1 ? 1 : Math.max(2, Math.ceil(possible * 0.3));
            return best && best.matched >= required ? { a: best.a, bx: best.bx, by: best.by } : null;
        }

        /* ================================================================ */
        /* WORLD SCANNER — entities, velocities, platforms                  */
        /* ================================================================ */

        function scanWorld(now) {
            syncExposedMap();
            if (!gameWorld || !gameWorld.children) return;
            const dt = lastScanTime ? Math.min((now - lastScanTime) / 1000, 0.1) : STEP;
            lastScanTime = now;
            frameCount++;

            for (let i = 0; i < gameWorld.children.length; i++) {
                const child = gameWorld.children[i];
                if (!child || !child.transform || child === arcGraphics || child._stSkip) continue;
                if (child._bonkId === undefined) child._bonkId = pixiObjectId++;

                let e = ents.get(child._bonkId);
                if (!e) {
                    e = { obj: child, x: child.x, y: child.y, vx: 0, vy: 0, pvy: 0, moved: 0, isPlayer: false, name: null, born: frameCount, seen: 0 };
                    ents.set(child._bonkId, e);
                }
                e.obj = child;
                e.seen = frameCount;

                if (!e.isPlayer && child.children) {
                    for (let j = 0; j < child.children.length; j++) {
                        const c = child.children[j];
                        if (c && c._text) { e.isPlayer = true; e.name = c._text.trim(); break; }
                    }
                }

                const dx = child.x - e.x, dy = child.y - e.y;
                if (dt > 0 && (dx || dy || frameCount % 2 === 0)) {
                    // velocities in px/s, lightly smoothed (render is lerped, this averages out)
                    const nvx = dx / dt, nvy = dy / dt;
                    if (Math.abs(nvx) < 6000 && Math.abs(nvy) < 6000) {
                        e.pvy = e.vy;
                        e.vx = e.vx * 0.6 + nvx * 0.4;
                        e.vy = e.vy * 0.6 + nvy * 0.4;
                        // gravity calibration: object in free fall gains vy steadily
                        if (bot.enabled && !e.isPlayer && e.moved > 20 && nvy > e.pvy + 1) {
                            const g = (nvy - e.pvy) / dt;
                            if (g > 50 && g < 3000 && bot.gravitySamples.length < 600) {
                                bot.gravitySamples.push(g);
                                if (bot.gravitySamples.length >= 25) bot.gravity = median(bot.gravitySamples);
                            }
                        }
                        // restitution calibration: falling→rising flip near a platform top
                        // is a real bounce; |vy after| / |vy before| is the bounciness
                        if (!e.isPlayer && e.moved > 20 && e.rvy !== undefined
                            && e.rvy > 50 && nvy < -25 && nearPlatformTop(e.x, e.y)) {
                            const rest = -nvy / e.rvy;
                            if (rest > 0.05 && rest < 1.2 && bot.restSamples.length < 300) {
                                bot.restSamples.push(rest);
                                if (bot.restSamples.length >= 3) bot.restitution = median(bot.restSamples);
                            }
                        }
                        e.rvy = nvy;
                    }
                    e.moved += Math.abs(dx) + Math.abs(dy);
                }
                e.x = child.x; e.y = child.y;
            }

            // Objects and map bodies live in SIBLINGS of gameWorld (roundContainer
            // etc.), not inside it. The old walk saw exactly the player discs
            // (nEnt always equalled nPlayer: no object targets, no disc danger).
            // Walk the sibling trees too and mark those entries mapBody.
            if (sceneRoot && sceneRoot !== gameWorld) {
                const stack = [];
                for (const c of sceneRoot.children) {
                    if (c && c !== gameWorld && c !== arcGraphics && !c._stSkip && c.transform)
                        stack.push([c, 0]);
                }
                let budget = 500;
                while (stack.length && budget > 0) {
                    const pair = stack.pop();
                    const child = pair[0], depth = pair[1];
                    budget--;
                    if (child._bonkId === undefined) child._bonkId = pixiObjectId++;
                    // position in gameWorld space: nested children report parent-
                    // local coords, which made aim distances garbage (bot was
                    // sprinting off maps at >1400 px/s toward phantom targets)
                    let px = child.x, py = child.y;
                    try {
                        const g = child.toGlobal({ x: 0, y: 0 });
                        const l = gameWorld.toLocal(g);
                        px = l.x; py = l.y;
                    } catch (err) { /* PIXI signature drift: keep local coords */ }
                    let e = ents.get(child._bonkId);
                    if (!e) {
                        e = { obj: child, x: px, y: py, vx: 0, vy: 0, pvy: 0, moved: 0,
                              isPlayer: false, name: null, born: frameCount, seen: 0, mapBody: true };
                        ents.set(child._bonkId, e);
                    } else {
                        const dx = px - e.x, dy = py - e.y;
                        if (dt > 0 && (dx || dy)) {
                            const nvx = dx / dt, nvy = dy / dt;
                            if (Math.abs(nvx) < 6000 && Math.abs(nvy) < 6000) {
                                e.pvy = e.vy;
                                e.vx = e.vx * 0.6 + nvx * 0.4;
                                e.vy = e.vy * 0.6 + nvy * 0.4;
                            }
                            e.moved += Math.abs(dx) + Math.abs(dy);
                        }
                        e.x = px; e.y = py;
                    }
                    e.obj = child;
                    e.seen = frameCount;
                    if (child.children && depth < 4) {
                        for (const k of child.children) {
                            if (k && k.transform && !k._stSkip) stack.push([k, depth + 1]);
                        }
                    }
                }
            }

            // drop stale records (containers are rebuilt every round)
            for (const [id, e] of ents) {
                if (frameCount - e.seen > 90) ents.delete(id);
            }

            // keep geometry fresh for calibration even while the bot is off
            if (frameCount % 20 === 0 && gameWorld) dbg.platforms = getPlatforms();
        }

        function nearPlatformTop(x, y) {
            const ps = dbg.platforms;
            if (!ps) return true; // no geometry yet: accept, median sorts it out
            for (let i = 0; i < ps.length; i++) {
                const p = ps[i];
                if (x >= p.x0 - 25 && x <= p.x1 + 25 && y > p.y0 - 130 && y < p.y0 + 25) return true;
            }
            return false;
        }

        function entRect(e) {
            try {
                const b = e.obj.getLocalBounds();
                const sx = Math.abs(e.obj.scale?.x ?? 1), sy = Math.abs(e.obj.scale?.y ?? 1);
                return { x0: e.obj.x + b.x * sx, x1: e.obj.x + (b.x + b.width) * sx, y0: e.obj.y + b.y * sy, y1: e.obj.y + (b.y + b.height) * sy };
            } catch (err) { return null; }
        }

        function localPointInGameWorld(obj, x, y) {
            const a = obj.worldTransform;
            const g = gameWorld && gameWorld.worldTransform;
            if (!a || !g) return null;
            const gx = a.a * x + a.c * y + a.tx, gy = a.b * x + a.d * y + a.ty;
            const det = g.a * g.d - g.b * g.c;
            if (Math.abs(det) < 1e-10) return null;
            const dx = gx - g.tx, dy = gy - g.ty;
            return { x: (dx * g.d - dy * g.c) / det, y: (dy * g.a - dx * g.b) / det };
        }

        function transformedBounds(obj, points) {
            let x0 = 1e18, x1 = -1e18, y0 = 1e18, y1 = -1e18;
            for (const point of points) {
                const p = localPointInGameWorld(obj, point[0], point[1]);
                if (!p) return null;
                x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
                y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
            }
            return x1 > x0 && y1 > y0 ? { x0, x1, y0, y1, deadly: false, re: null } : null;
        }

        // Extract each Graphics primitive and transform it through the complete
        // PIXI scene graph into gameWorld coordinates.
        function shapeRects(k) {
            const rects = [];
            const gds = (k.geometry && k.geometry.graphicsData) || k.graphicsData;
            if (gds && gds.length) {
                for (let i = 0; i < gds.length && rects.length < 200; i++) {
                    const sh = gds[i].shape;
                    if (!sh) continue;
                    let points;
                    if (sh.width !== undefined) {
                        points = [[sh.x, sh.y], [sh.x + sh.width, sh.y], [sh.x + sh.width, sh.y + sh.height], [sh.x, sh.y + sh.height]];
                    } else if (sh.radius !== undefined) {
                        points = [[sh.x - sh.radius, sh.y - sh.radius], [sh.x + sh.radius, sh.y - sh.radius], [sh.x + sh.radius, sh.y + sh.radius], [sh.x - sh.radius, sh.y + sh.radius]];
                    }
                    else if (sh.points && sh.points.length >= 6) {
                        points = [];
                        for (let p = 0; p < sh.points.length; p += 2) points.push([sh.points[p], sh.points[p + 1]]);
                    } else continue;
                    const rc = transformedBounds(k, points);
                    if (rc) rects.push(rc);
                }
            } else if (k.texture && typeof k.getLocalBounds === 'function') {
                // Bonk usually caches platform Graphics as `graphicTexture`
                // sprites. Their local bounds still preserve the fixture box.
                try {
                    const b = k.getLocalBounds();
                    if (b && b.width > 0 && b.height > 0) {
                        const rc = transformedBounds(k, [
                            [b.x, b.y], [b.x + b.width, b.y],
                            [b.x + b.width, b.y + b.height], [b.x, b.y + b.height]
                        ]);
                        if (rc) rects.push(rc);
                    }
                } catch (e) { }
            }
            return rects;
        }

        function collectGraphics(root, out, depth, skipRoot) {
            if (!root || root === skipRoot || !root.visible || depth > 8) return;
            if ((root.geometry && root.geometry.graphicsData) || root.graphicsData || (root.texture && typeof root.getLocalBounds === 'function')) out.push(root);
            if (!root.children) return;
            for (const child of root.children) collectGraphics(child, out, depth + 1, skipRoot);
        }

        // visible geometry, split into statics and currently-standable movers
        function getPixiGeometry() {
            const statics = [], movers = [];
            const S = currentPPM / BASE_RADIUS_PPM;
            for (const e of ents.values()) {
                if (e.isPlayer || !e.obj.visible || frameCount - e.born < 10) continue;
                if (e.mapBody && e.moved <= 8) continue;  // static map rects: covered by the sceneRoot walk
                if (frameCount - e.seen > 2) continue;    // only children actually in the scene
                if (dbg.targetId != null && e.obj._bonkId === dbg.targetId) continue; // never stand on the chase target
                const speed = Math.hypot(e.vx, e.vy);
                const isStatic = e.moved <= 8;
                const graphics = [];
                collectGraphics(e.obj, graphics, 0);
                for (let i = 0; i < graphics.length; i++) {
                    const rects = shapeRects(graphics[i]);
                    for (let j = 0; j < rects.length; j++) {
                        const rc = rects[j];
                        const w = rc.x1 - rc.x0, h = rc.y1 - rc.y0;
                        if (w < 15 || w > 6000 || h > 6000) continue;
                        if (isStatic) statics.push(rc);
                        else if ((speed < 30 && w >= 50 * S) || w > 260 * S) movers.push(rc);
                    }
                }
            }
            // Bonk 2.x keeps players in `discContainer` (gameWorld) and map
            // bodies in a sibling `roundContainer`. Scan that sibling tree for
            // platform Graphics and cached graphicTexture Sprites, while
            // excluding the player layer and our overlay.
            if (sceneRoot && sceneRoot !== gameWorld) {
                const renderables = [];
                collectGraphics(sceneRoot, renderables, 0, gameWorld);
                for (const renderable of renderables) {
                    if (renderable === arcGraphics) continue;
                    for (const rc of shapeRects(renderable)) {
                        const w = rc.x1 - rc.x0, h = rc.y1 - rc.y0;
                        if (w < 15 || w > 6000 || h < 2 || h > 6000) continue;
                        statics.push(rc);
                    }
                }
                dbg.platformRenderables = renderables.length;
            } else dbg.platformRenderables = 0;
            dbg.visualPlatforms = statics.length;
            return { statics, movers };
        }

        // give a moving PIXI rect the death/bounciness attributes of the map's
        // non-static fixture that best matches its size
        function attributeMatch(rc, scale) {
            if (!bot.map || !bot.map.movers.length) return rc;
            const w = rc.x1 - rc.x0, h = rc.y1 - rc.y0;
            let best = null, bestErr = 0.3;
            for (const mv of bot.map.movers) {
                const err = Math.abs(mv.w * scale - w) / Math.max(w, 1) + Math.abs(mv.h * scale - h) / Math.max(h, 1);
                if (err < bestErr) { bestErr = err; best = mv; }
            }
            if (best) { rc.deadly = best.deadly; rc.re = best.re; }
            return rc;
        }

        // geometry with REAL attributes: parsed map fixtures (death `d`,
        // restitution `re`) aligned onto the live scene; moving platforms
        // keep their live PIXI positions. Falls back to visual geometry.
        function getPlatforms() {
            window.__stBridgeEx = window.__stBridgeEx || {};
            window.__stBridgeEx.plats = getPlatforms;
            const pixi = getPixiGeometry();
            if (bot.map && bot.map.statics.length && pixi.statics.length) {
                let tf = bot.mapTransform;
                // Re-solve about once a second: an alignment locked from one bad
                // frame (round-intro tween, camera zoom) shifts every platform
                // rect sideways and makes the bot aim beside the real platform.
                if (!tf || frameCount - (bot.mapTransformSolvedAt || -1e9) >= 60) {
                    bot.mapTransformSolvedAt = frameCount;
                    tf = solveMapTransform(bot.map.statics, pixi.statics) || tf;
                }
                if (tf) {
                    bot.mapTransform = tf;
                    bot.mapAligned = true;
                    const out = bot.map.statics.map(r => ({
                        x0: r.x0 * tf.a + tf.bx, x1: r.x1 * tf.a + tf.bx,
                        y0: r.y0 * tf.a + tf.by, y1: r.y1 * tf.a + tf.by,
                        deadly: r.deadly, re: r.re
                    }));
                    for (const mv of pixi.movers) out.push(attributeMatch(mv, tf.a));
                    out.sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0));
                    return out.slice(0, 48);
                }
            }
            bot.mapTransform = null;
            bot.mapAligned = false;
            const out = pixi.statics.concat(pixi.movers);
            out.sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0));
            return out.slice(0, 48);
        }

        function myEnt() {
            if (!myPlayerContainer) return null;
            const e = ents.get(myPlayerContainer._bonkId);
            if (!e || !myPlayerContainer.visible) return null;
            return e;
        }

        function pickTarget(me) {
            const S = currentPPM / BASE_RADIUS_PPM;
            function nearestObject() {
                let best = null, bestD = 1e18, resting = null, restD = 1e18;
                for (const e of ents.values()) {
                    if (e.isPlayer || !e.obj.visible) continue;
                    const r = entRect(e);
                    if (!r) continue;
                    const w = r.x1 - r.x0, h = r.y1 - r.y0;
                    if (w > 260 * S || h > 260 * S || w < 6) continue;          // not map/background sized, not dust
                    // map-body entries: statics only count when ball-sized (kickoff
                    // disc); dynamic ones only when small - never chase platforms
                    if (e.mapBody && (e.moved >= 25 ? (w > 120 * S || h > 120 * S)
                                                    : (w > 60 * S || h > 60 * S))) continue;
                    const d = (e.x - me.x) ** 2 + (e.y - me.y) ** 2;
                    if (e.moved >= 25) {                                        // proven dynamic
                        if (d < bestD) { bestD = d; best = { e, kind: 'object', r: Math.max(w, h) / 2 }; }
                    } else if (w <= 60 * S && h <= 60 * S && d < restD) {
                        // ball-sized but not moving yet (kickoff): still chase it —
                        // a resting ball used to be invisible and left the bot idle
                        restD = d; resting = { e, kind: 'object', r: Math.max(w, h) / 2 };
                    }
                }
                return best || resting;
            }
            function nearestPlayer() {
                let best = null, bestD = 1e18;
                for (const e of ents.values()) {
                    if (!e.isPlayer || e === me || !e.obj.visible) continue;
                    if (myUserName && e.name === myUserName.trim()) continue;
                    const d = (e.x - me.x) ** 2 + (e.y - me.y) ** 2;
                    if (d < bestD) { bestD = d; best = { e, kind: 'player', r: currentPPM }; }
                }
                return best;
            }
            if (bot.gameMode === 'arrows') return nearestPlayer();   // arrows mode: duel players, there is no ball
            if (bot.mode === 'ball') return nearestObject();
            if (bot.mode === 'player') return nearestPlayer();
            return bot.strategy === 'aggressive' ? (nearestPlayer() || nearestObject()) : (nearestObject() || nearestPlayer());
        }

        /* ================================================================ */
        /* TRAJECTORY MATH                                                  */
        /* ================================================================ */

        function median(arr) {
            const a = arr.slice().sort((x, y) => x - y);
            return a[Math.floor(a.length / 2)];
        }

        // ballistic path with rect bounces; positions px, velocities px/s.
        // `restitution` is the fallback — platforms with a real map `re` use it.
        function predictPath(x, y, vx, vy, r, platforms, steps, restitution, ax) {
            const path = [];
            const g = bot.gravity;
            for (let i = 0; i < steps; i++) {
                vy += g * STEP;
                if (ax) vx += ax * STEP;
                x += vx * STEP; y += vy * STEP;
                for (let p = 0; p < platforms.length; p++) {
                    const pl = platforms[p];
                    if (x + r < pl.x0 || x - r > pl.x1 || y + r < pl.y0 || y - r > pl.y1) continue;
                    const rest = (pl.re != null) ? pl.re : restitution;
                    // resolve along the axis of least penetration; a disc that
                    // barely dips below a top edge pops over the corner
                    const px = Math.min(x + r - pl.x0, pl.x1 - (x - r));
                    const py = Math.min(y + r - pl.y0, pl.y1 - (y - r));
                    const cornerPop = vy > 0 && (y + r - pl.y0) < r * 0.6 && y < (pl.y0 + pl.y1) / 2;
                    if (py < px || cornerPop) {
                        if (y < (pl.y0 + pl.y1) / 2) { y = pl.y0 - r; if (vy > 0) vy = -vy * rest; }
                        else { y = pl.y1 + r; if (vy < 0) vy = -vy * rest; }
                        vx *= 0.985;
                    } else {
                        if (x < (pl.x0 + pl.x1) / 2) { x = pl.x0 - r; if (vx > 0) vx = -vx * rest; }
                        else { x = pl.x1 + r; if (vx < 0) vx = -vx * rest; }
                    }
                    break;
                }
                path.push({ x, y, vx, vy });
            }
            return path;
        }

        // coarse bang-bang steps needed to cover dx starting at vx (px, px/s).
        // Signed: momentum carrying away from the target must be braked off
        // first, which costs both time and extra ground.
        function stepsToReachX(dx, vx) {
            if (Math.abs(dx) < 2) return 0;
            if (dx < 0) { dx = -dx; vx = -vx; }           // mirror so the target is +x
            const a = Math.max(bot.accelX * STEP * STEP, 1e-6);
            const v = vx * STEP;                          // px per step
            if (v >= 0) return (-v + Math.sqrt(v * v + 2 * a * dx)) / a;
            const brakeSteps = -v / a;
            const overshoot = v * v / (2 * a);            // ground lost while braking
            return brakeSteps + Math.sqrt(2 * (dx + overshoot) / a);
        }

        function platformUnder(platforms, x, y) {
            let best = null, bestTop = 1e18;
            for (let i = 0; i < platforms.length; i++) {
                const p = platforms[i];
                if (p.deadly) continue; // death platforms are not ground
                if (x >= p.x0 - 8 && x <= p.x1 + 8 && p.y0 >= y - 15 && p.y0 < bestTop) { best = p; bestTop = p.y0; }
            }
            return best;
        }

        // the kill line is the bottom edge of the screen, in world coordinates
        function screenBottomWorldY() {
            try {
                const canvas = document.querySelector('#gamerenderer canvas');
                if (!canvas || !gameWorld) return null;
                const wt = gameWorld.transform.worldTransform;
                if (!wt || !wt.d) return null;
                return (canvas.height - wt.ty) / wt.d;
            } catch (e) { return null; }
        }

        function computeDeathY(platforms) {
            const sb = screenBottomWorldY();
            if (sb != null) return sb + currentPPM;      // fully past the bottom edge
            let lowestBottom = -1e18;
            for (const p of platforms) lowestBottom = Math.max(lowestBottom, p.y1);
            return lowestBottom + 150 * (currentPPM / BASE_RADIUS_PPM);
        }

        // simulate 2.5s ahead: 'brake' = stop as hard as possible; a number =
        // constant thrust (px/s^2) with up held (softened gravity) to try to
        // reach the far side of a gap. True = we live, false = we die.
        function simSurvives(me, platforms, deathY, mode, upAssist) {
            const r = currentPPM;
            const g = upAssist ? bot.gravity * 0.55 : bot.gravity;
            let x = me.x, y = me.y, vx = me.vx, vy = me.vy;
            let airborneSteps = 0; // thrust mode must actually jump before "landing" counts
            for (let i = 0; i < 75; i++) {
                if (mode === 'brake') {
                    if (vx !== 0) {
                        const nvx = vx - Math.sign(vx) * bot.accelX * 0.75 * STEP;
                        vx = (Math.sign(nvx) !== Math.sign(vx)) ? 0 : nvx;
                    }
                } else vx += mode * STEP;
                vy += g * STEP;
                x += vx * STEP; y += vy * STEP;
                let grounded = false;
                for (let p = 0; p < platforms.length; p++) {
                    const pl = platforms[p];
                    if (x + r < pl.x0 || x - r > pl.x1 || y + r < pl.y0 || y - r > pl.y1) continue;
                    if (pl.deadly) return false;         // touching a death platform = dead
                    const px = Math.min(x + r - pl.x0, pl.x1 - (x - r));
                    const py = Math.min(y + r - pl.y0, pl.y1 - (y - r));
                    const cornerPop = vy > 0 && (y + r - pl.y0) < r * 0.6 && y < (pl.y0 + pl.y1) / 2;
                    if (py < px || cornerPop) {
                        if (y < (pl.y0 + pl.y1) / 2) {
                            y = pl.y0 - r;
                            if (vy > 0) vy = -vy * (pl.re != null ? pl.re : 0);
                            grounded = vy > -40;
                            vx *= 0.98; // light rolling resistance
                        } else { y = pl.y1 + r; if (vy < 0) vy = 0; }
                    } else {
                        if (x < (pl.x0 + pl.x1) / 2) { x = pl.x0 - r; } else { x = pl.x1 + r; }
                        vx = 0;
                    }
                    break;
                }
                if (y > deathY) return false;
                if (!grounded) airborneSteps++;
                if (grounded) {
                    if (mode === 'brake') { if (Math.abs(vx) < 15) return true; }   // came to rest
                    else if (airborneSteps >= 3) return true;                       // jumped AND landed
                }
            }
            return y < deathY; // survived the whole horizon
        }

        // safe: braking keeps us alive. commit: braking dies but full thrust in
        // some direction (a gap jump) lands — hold that direction. doomed: flee.
        function assessSafety(me, platforms, deathY) {
            if (!platforms.length) return { status: 'safe' };
            if (simSurvives(me, platforms, deathY, 'brake', false)) return { status: 'safe' };
            const pref = me.vx >= 0 ? 1 : -1;
            if (simSurvives(me, platforms, deathY, pref * bot.accelX, true)) return { status: 'commit', dir: pref };
            if (simSurvives(me, platforms, deathY, -pref * bot.accelX, true)) return { status: 'commit', dir: -pref };
            return {
                status: 'doomed',
                // may be null: with nothing reachable there is nowhere to flee
                flee: platformUnder(platforms, me.x, me.y) || nearestPlatform(platforms, me.x, me.y) || widestSafePlatform(platforms, me.y)
            };
        }

        // can we jump the gap toward `dir` from here and land alive?
        function canCross(me, platforms, deathY, dir) {
            return simSurvives(me, platforms, deathY, dir * bot.accelX, true);
        }

        function nearestPlatform(platforms, x, y) {
            let best = null, bestD = 1e18;
            for (const p of platforms) {
                if (p.deadly) continue;      // never flee onto a death platform
                if (p.y0 < y - 40) continue; // only ones we can land on
                const cx = Math.max(p.x0, Math.min(p.x1, x));
                const d = Math.abs(cx - x) + (p.y0 - y) * 0.3;
                if (d < bestD) { bestD = d; best = p; }
            }
            return best;
        }

        // widest non-deadly platform we could still land on; tops more than
        // ~60px above us can't be reached while falling, so they don't count
        function widestSafePlatform(platforms, y) {
            for (let i = 0; i < platforms.length; i++) {
                const p = platforms[i];
                if (!p.deadly && p.y0 > y - 60) return p;
            }
            return null;
        }

        function strategyProfile() {
            return STRATEGIES[bot.strategy] || STRATEGIES.balanced;
        }

        // Survival lock is stricter than the emergency simulation: targeting
        // is allowed only while grounded, well inside a safe platform, and able
        // to stop before either edge at the current horizontal speed.
        function assessPlatformSecurity(me, platforms) {
            const support = platformUnder(platforms, me.x, me.y);
            const home = support || nearestPlatform(platforms, me.x, me.y) || widestSafePlatform(platforms, me.y);
            // No reachable platform (open-air map, or everything is above us):
            // there is nowhere to run to, so don't lock into a retreat — stay
            // free-flying and let targeting keep working.
            if (!home) return { locked: false, grounded: false, home: null, reason: 'free-fly' };

            const profile = strategyProfile();
            const r = currentPPM;
            const width = home.x1 - home.x0;
            const margin = Math.min(width * profile.maxMarginRatio, Math.max(profile.edgeMarginR * r, width * profile.edgeMarginRatio));
            const safeLeft = home.x0 + margin, safeRight = home.x1 - margin;
            const verticalGap = home.y0 - (me.y + r);
            const grounded = support === home && verticalGap > -0.65 * r && verticalGap < 0.9 * r;
            const brakeDistance = (me.vx * me.vx) / (2 * Math.max(bot.accelX * profile.brakeFactor, 1));
            const stopX = me.x + Math.sign(me.vx) * brakeDistance;
            const inside = me.x >= safeLeft && me.x <= safeRight;
            const stoppingInside = stopX >= safeLeft && stopX <= safeRight;

            let reason = null;
            if (!grounded) reason = 'land';
            else if (!inside) reason = 'edge';
            else if (!stoppingInside) reason = 'brake';
            return {
                locked: reason !== null,
                grounded,
                home,
                reason,
                safeLeft,
                safeRight,
                aimX: Math.max(safeLeft, Math.min(safeRight, (home.x0 + home.x1) / 2)),
                aimY: home.y0 - r
            };
        }

        function playerTargetIsSafe(target, home, platforms) {
            if (!target || target.kind !== 'player') return true;
            if (!home) return platforms.length === 0;   // open-air map: nothing to fall off
            const profile = strategyProfile();
            if (!profile.proactivePlayers) return false;
            const targetPlatform = platformUnder(platforms, target.e.x, target.e.y);
            if (!targetPlatform) return false;
            const margin = Math.min((targetPlatform.x1 - targetPlatform.x0) * profile.maxMarginRatio, profile.playerMarginR * currentPPM);
            const inside = target.e.x >= targetPlatform.x0 + margin && target.e.x <= targetPlatform.x1 - margin;
            return inside && (targetPlatform === home || profile.allowPlayerGap);
        }

        // Time and miss distance at closest approach for a moving projectile.
        // `r` is projectile-relative-to-player position; `v` is projectile velocity.
        function projectileClosestApproach(rx, ry, vx, vy) {
            if (![rx, ry, vx, vy].every(Number.isFinite)) return null;
            const speed2 = vx * vx + vy * vy;
            if (speed2 < 1) return null;
            const time = -(rx * vx + ry * vy) / speed2;
            if (!Number.isFinite(time) || time <= 0) return null;
            return { time, distance: Math.hypot(rx + vx * time, ry + vy * time) };
        }
        // Make the pure kinematics visible in the bot diagnostics for offline checks.
        window.__stBridgeEx.projectileClosestApproach = projectileClosestApproach;

        // incoming discs/arrows: dynamic mapBody ents closing fast. ramThreat
        // only watches players, so projectiles used to sail in unopposed and
        // knock the bot off the map (observed vx -1477 / x -591 launches).
        function findProjectileThreat(me) {
            const S = currentPPM / BASE_RADIUS_PPM;
            let worst = null;
            for (const e of ents.values()) {
                if (!e.mapBody || e.isPlayer || !e.obj.visible) continue;
                if (e.moved < 25) continue;                       // static: not flying
                const sp = Math.hypot(e.vx, e.vy);
                if (sp < 250) continue;                           // drifting junk
                const r = entRect(e);
                if (!r) continue;
                const w = r.x1 - r.x0, h = r.y1 - r.y0;
                if (w > 120 * S || h > 120 * S) continue;         // not a projectile
                const rx = e.x - me.x, ry = e.y - me.y;
                const d = Math.hypot(rx, ry);
                if (d > 8 * currentPPM || d < 1) continue;
                const projection = projectileClosestApproach(rx, ry, e.vx, e.vy);
                if (!projection || projection.time > 0.45) continue; // no near-term future collision
                if (projection.distance > 2.6 * currentPPM) continue;
                if (!worst || projection.time < worst.t) {
                    worst = { e, t: projection.time, closest: projection.distance, dir: Math.sign(rx) || 1, distance: d };
                }
            }
            return worst;
        }

        function assessRamThreat(me, player, home, platforms) {
            if (!player || !player.isPlayer || !home || player === me || !player.obj.visible) return null;
            if (platformUnder(platforms, player.x, player.y) !== home) return null;
            const rx = player.x - me.x, ry = player.y - me.y;
            const rvx = player.vx - me.vx, rvy = player.vy - me.vy;
            const profile = strategyProfile();
            const distance = Math.hypot(rx, ry);
            const relativeSpeed2 = rvx * rvx + rvy * rvy;
            if (distance > 10 * currentPPM || relativeSpeed2 < 1) return null;
            const approach = rx * rvx + ry * rvy;
            if (approach >= 0) return null;
            const closingSpeed = -approach / Math.max(distance, 1);
            if (closingSpeed < profile.ramClosing) return null;
            const time = -approach / relativeSpeed2;
            if (time <= 0 || time > profile.ramHorizon) return null;
            const closestX = rx + rvx * time, closestY = ry + rvy * time;
            const closest = Math.hypot(closestX, closestY);
            if (closest > profile.ramClosestR * currentPPM) return null;
            return { e: player, time, closest, closingSpeed, dir: Math.sign(rx) || 1, distance };
        }

        function findRamThreat(me, home, platforms) {
            let best = null;
            for (const player of ents.values()) {
                const threat = assessRamThreat(me, player, home, platforms);
                if (threat && (!best || threat.time < best.time || (threat.time === best.time && threat.closest < best.closest))) best = threat;
            }
            return best;
        }

        /* ================================================================ */
        /* THE BRAIN — ~30Hz inside the render loop                         */
        /* ================================================================ */

        // ---- game-mode assists: arrows (bot runs the bow) + grapple (holds G) ----
        function applyGameModeAssists(now, off) {
            const M = window.__soloTeleport;
            if (!M) return;
            const arrows = !off && bot.gameMode === 'arrows';
            const grapple = !off && bot.gameMode === 'grapple';
            if (arrows) {
                // force auto-release while the bot is aiming; remember the user's choice
                if (bot._autoWas === undefined) { bot._autoWas = M.bow.autoFire; M.bow.autoFire = true; }
                const held = !!M.bow.held;
                if (held) {
                    bot._bowPrev = true;
                    if (!bot._drawStart) bot._drawStart = now;
                    if (now - bot._drawStart > 2500) M.bow.held = false;   // never freeze on an unalignable shot
                } else if (bot._bowPrev) {
                    bot._bowPrev = false; bot._drawStart = 0; bot._nextDraw = now + 350;   // just fired: reload delay
                } else if (now >= (bot._nextDraw || 0)) {
                    M.bow.held = true; bot._drawStart = now;               // start the next draw
                }
            } else if (bot._autoWas !== undefined) {
                M.bow.held = false;
                M.bow.autoFire = bot._autoWas;
                bot._autoWas = undefined; bot._bowPrev = false; bot._drawStart = 0; bot._nextDraw = 0;
            }
            if (grapple) {
                // the menu's collision predictor manages the hook; the bot just holds G
                if (bot._grapWas === undefined) { bot._grapWas = M.bots.grapple; M.bots.grapple = true; }
                M.bots.gHeld = true;
            } else if (bot._grapWas !== undefined) {
                M.bots.gHeld = false;
                if (!bot._grapWas) M.bots.grapple = false;
                if (M.releaseBots) M.releaseBots();
                bot._grapWas = undefined;
            }
        }
        function detectGameMode(state, now) {
            if (bot.gameModeLocked || !state) return;
            let m = null;
            const M = window.__soloTeleport;
            const gs = M && M.gameSettings;
            if (gs && bot._gsRef !== gs) {
                bot._gsRef = gs;
                try { bot._gsBlob = JSON.stringify(gs).toLowerCase(); } catch (e) { bot._gsBlob = ''; }
            }
            const blob = bot._gsBlob || '';
            if (blob.includes('arrow')) m = 'arrows';
            else if (blob.includes('grapple')) m = 'grapple';
            else if (blob.includes('classic')) m = 'classic';
            if (Array.isArray(state.projectiles) && state.projectiles.length) { m = 'arrows'; bot._arrowAt = now; }
            if (bot._arrowAt && now - bot._arrowAt < 12000) m = 'arrows';
            if (!bot._keyDump) {
                bot._keyDump = true;
                try {
                    const d0 = Array.isArray(state.discs) ? state.discs.find(Boolean) : null;
                    const sk = Object.keys(state), dk = d0 ? Object.keys(d0) : [];
                    if (M) M.log('state keys: ' + sk.join(',') + ' | disc keys: ' + dk.join(','));
                    if (sk.concat(dk).some(k => /grapple/i.test(k))) m = m || 'grapple';
                } catch (e) {}
            }
            if (m && m !== bot.gameMode) {
                bot.gameMode = m;
                try { if (window.__bonkMenuAi && window.__bonkMenuAi.say) window.__bonkMenuAi.say('game mode: ' + m); } catch (e) {}
            }
        }
        function think(now) {
            if (!bot.enabled) { applyGameModeAssists(now, true); return; }
            const MT = window.__soloTeleport;
            detectGameMode(MT && MT.lastState, now);
            applyGameModeAssists(now, false);
            const me = myEnt();
            if (!me) {
                releaseAll();
                if (bot.wasInRound) { chatFeedback('waiting for next round…'); bot.wasInRound = false; }
                bot.roundStartAt = 0;
                dbg.objPath = dbg.mePath = dbg.goPath = dbg.aim = null;
                return;
            }
            if (!bot.wasInRound) {
                bot.wasInRound = true;
                bot.roundStartAt = now;
                chatFeedback('round live — engaging in 2.5s.');
            }
            // hold while the map-name text is on screen at round start
            if (now - bot.roundStartAt < 2500) { releaseAll(); return; }

            const S = currentPPM / BASE_RADIUS_PPM;
            const platforms = getPlatforms();
            const security = assessPlatformSecurity(me, platforms);
            const profile = strategyProfile();
            const home = security.home;
            const ramThreat = findRamThreat(me, home, platforms);
            const projThreat = findProjectileThreat(me);
            dbg.projThreat = projThreat;
            let target = pickTarget(me);   // always pick; the locked branch below decides whether to engage
            // Players are only worth pursuing when they are over our current
            // safe platform and away from its edges. Never leave an island for one.
            if (!playerTargetIsSafe(target, home, platforms)) target = null;
            if (!target) { dbg.targetId = null; dbg.targetKind = null; }
            const want = { left: false, right: false, up: false, down: false, heavy: false };
            bot.lastWant = null;
            const deathY = computeDeathY(platforms);
            bot.lastDeathY = deathY;
            bot.lastMe = me ? { x: Math.round(me.x), y: Math.round(me.y),
                                vx: Math.round(me.vx || 0), vy: Math.round(me.vy || 0) } : null;
            let aimX = me.x, aimY = me.y;
            let forced = false, crossing = false;

            // ---- safety first ----
            const safety = assessSafety(me, platforms, deathY);
            dbg.danger = safety.status === 'doomed';
            dbg.survivalLock = security.locked;
            dbg.survivalReason = security.reason;
            dbg.ramThreat = ramThreat;
            if (safety.status === 'commit') {
                // mid gap-jump: braking would kill us, thrusting lands — hold the line
                forced = true;
                want[safety.dir > 0 ? 'right' : 'left'] = true;
                want.up = true;
                aimX = me.x + safety.dir * 8 * currentPPM; aimY = me.y;
                dbg.objPath = null; dbg.target = null;
            } else if (safety.status === 'doomed' && safety.flee) {
                const flee = safety.flee;
                const cx = (flee.x0 + flee.x1) / 2;
                aimX = Math.max(flee.x0 + 2.5 * currentPPM, Math.min(flee.x1 - 2.5 * currentPPM, me.x * 0.4 + cx * 0.6));
                aimY = flee.y0 - 2 * currentPPM;
                dbg.objPath = null;
                dbg.target = null;
            } else if (security.locked && !(bot.crossingUntil && now < bot.crossingUntil)
                       && (dbg.danger || !target)) {
                // Establish or recover safe platform contact before engaging.
                // (a sanctioned gap crossing keeps lock immunity for its commit window)
                if (home) {
                    aimX = security.aimX;
                    aimY = security.aimY;
                } else if (me.vy > 0) want.up = true;
                dbg.objPath = null;
                dbg.target = null;
            } else if (ramThreat && security.grounded && profile.counterDriveR > 0) {
                // Counter-drive only far enough to meet the rammer, while
                // remaining inside the platform's guaranteed stopping zone.
                aimX = Math.max(security.safeLeft, Math.min(security.safeRight,
                    me.x + ramThreat.dir * Math.min(profile.counterDriveR * currentPPM, ramThreat.distance * 0.35)));
                aimY = me.y;
                dbg.objPath = null;
                dbg.target = ramThreat.e;
                dbg.targetKind = 'player';
                dbg.targetId = ramThreat.e.obj ? ramThreat.e.obj._bonkId : null;
            } else if (projThreat) {
                // sidestep the incoming line before anything offensive: move
                // away from the projectile's side, stay over safe ground
                const away = -projThreat.dir;
                const lo = home ? security.safeLeft - 2 * currentPPM : -1e9;
                const hi = home ? security.safeRight + 2 * currentPPM : 1e9;
                aimX = Math.max(lo, Math.min(hi, me.x + away * 3 * currentPPM));
                aimY = me.y - 1 * currentPPM;
                dbg.target = null;
                dbg.targetKind = null;
                dbg.targetId = null;
            } else if (target) {
                // ---- intercept the object ----
                const t = target.e;
                const rsum = target.r + currentPPM;
                const opath = predictPath(t.x, t.y, t.vx, t.vy, target.r, platforms, HORIZON, bot.restitution, 0);
                dbg.objPath = opath;
                let pick = null;
                for (let i = 0; i < opath.length; i++) {
                    const pt = opath[i];
                    if (pt.vy >= 0 && pt.y >= me.y - rsum * 2.2 && pt.y <= me.y + rsum) {
                        if (stepsToReachX(pt.x - me.x, me.vx) <= i + 5) { pick = { pt, t: i }; break; }
                    }
                }
                if (!pick) {
                    let bestScore = 1e18;
                    for (let j = 0; j < opath.length; j += 2) {
                        const q = opath[j];
                        const lag = Math.max(0, stepsToReachX(q.x - me.x, me.vx) - j);
                        const score = Math.abs(q.y - me.y) + lag * 30;
                        if (score < bestScore) { bestScore = score; pick = { pt: q, t: j }; }
                    }
                }
                if (pick) {
                    // aim from the outside face so hits push the object back to
                    // centre: ball left of centre -> aim right of it (and vice
                    // versa), otherwise every bonk feeds the ball off the edge.
                    const centerX = home ? (home.x0 + home.x1) / 2 : me.x;
                    const bias = Math.max(-14 * S, Math.min(14 * S, (centerX - pick.pt.x) * 0.06));
                    aimX = pick.pt.x + bias;
                    aimY = pick.pt.y + rsum * 0.55;                       // get under it
                    const pickPlat = platformUnder(platforms, pick.pt.x, pick.pt.y);
                    const sameIsland = home && pickPlat === home;
                    if (home && !sameIsland) {
                        const gapAllowed = target.kind === 'player' ? profile.allowPlayerGap : profile.allowObjectGap;
                        if (gapAllowed && pickPlat && canCross(me, platforms, deathY, Math.sign(pick.pt.x - me.x) || 1)) {
                            crossing = true;              // jumpable gap: go for it, unclamped
                            bot.crossingUntil = now + 1400;   // keep the lock from aborting the jump mid-air
                        } else {
                            // unreachable safely: hold our edge, feet on the ground
                            const holdMargin = Math.min((home.x1 - home.x0) * profile.maxMarginRatio,
                                (target.kind === 'player' ? profile.playerMarginR : profile.objectMarginR) * currentPPM);
                            aimX = Math.max(home.x0 + holdMargin, Math.min(home.x1 - holdMargin, aimX));
                            if (!pickPlat) aimY = home.y0 - 2 * currentPPM;
                        }
                    } else if (home) {
                        const chaseMargin = Math.min((home.x1 - home.x0) * profile.maxMarginRatio,
                            (target.kind === 'player' ? profile.playerMarginR : profile.objectMarginR) * currentPPM);
                        aimX = Math.max(home.x0 + chaseMargin, Math.min(home.x1 - chaseMargin, aimX));
                    }
                    // heavy right before contact = stronger bonk
                    const dNow = Math.hypot(t.x - me.x, t.y - me.y);
                    const closing = (t.x - me.x) * (t.vx - me.vx) + (t.y - me.y) * (t.vy - me.vy) < 0;
                    want.heavy = dNow < rsum * 2.6 && closing;
                }
                dbg.target = t;
                dbg.targetKind = target.kind;
                dbg.targetId = t.obj ? t.obj._bonkId : null;
            } else if (home) {
                aimX = (home.x0 + home.x1) / 2;                            // nothing to chase: hold centre
                aimY = home.y0 - 2 * currentPPM;
                dbg.objPath = null;
                dbg.target = null;
            }

            dbg.aim = { x: aimX, y: aimY };

            const groundedNow = home && (home.y0 - me.y) < 1.6 * currentPPM && (home.y0 - me.y) > -currentPPM;
            if (!forced) {
                // ---- horizontal bang-bang with predictive braking ----
                const ex = aimX - me.x;
                const brake = (me.vx * me.vx) / (2 * Math.max(bot.accelX, 1));
                if (ex > 6) { if (me.vx < 0 || brake < ex) want.right = true; else want.left = true; }
                else if (ex < -6) { if (me.vx > 0 || brake < -ex) want.left = true; else want.right = true; }

                // ---- vertical assists ----
                const ey = aimY - me.y;
                const grounded = groundedNow;
                if (ey < -1.2 * currentPPM) want.up = true;                    // target above: fight gravity
                else if (ey > 2.5 * currentPPM && me.vy >= 0) want.down = true; // target well below: fast-fall
                if (crossing && !grounded) want.up = true;                     // airborne over a gap: stretch the jump
                if (dbg.danger && me.vy > 0) want.up = true;                   // falling into danger: claw back
                if (want.up && want.down) want.down = false;                   // never fight the climb with fast-fall
            }

            // arrows mode: while the draw is held, runBow's aim-steering owns left/right
            if (bot.gameMode === 'arrows' && MT && MT.bow.held) { want.left = false; want.right = false; }
            // Heavy mode is the defensive brace. It may activate during edge
            // recovery, but never changes the survival movement direction.
            if (ramThreat && ramThreat.time <= profile.braceTime) want.heavy = true;

            // accel calibration — airborne thrust only: ground friction and
            // ball contacts contaminate the sample and drag accelX far below
            // the real thrust, which wrecks the braking math.
            const dir = want.right ? 1 : want.left ? -1 : 0;
            if (dir !== 0 && !groundedNow && bot._pvx !== undefined && bot._pvt) {
                const a = ((me.vx - bot._pvx) / Math.max((now - bot._pvt) / 1000, 0.01)) * dir;
                if (a > 30 && a < 3000 && bot.accelSamples.length < 400) {
                    bot.accelSamples.push(a);
                    if (bot.accelSamples.length >= 20) bot.accelX = median(bot.accelSamples);
                }
            }
            bot._pvx = me.vx; bot._pvt = now;

            // paths for the overlay
            dbg.mePath = predictPath(me.x, me.y, me.vx, me.vy, currentPPM, platforms, 45, 0.3, 0);
            dbg.goPath = dir !== 0 ? predictPath(me.x, me.y, me.vx, me.vy, currentPPM, platforms, 45, 0.3, dir * bot.accelX) : null;
            dbg.platforms = platforms;

            bot.lastWant = { left: want.left, right: want.right, up: want.up,
                              down: want.down, heavy: want.heavy };
            bot.lastSafety = safety.status;
            applyKeys(want);
        }

        /* ================================================================ */
        /* SYNTHETIC INPUT                                                  */
        /* ================================================================ */

        function keyEvent(type, keyCode, code) {
            const ev = new KeyboardEvent(type, { bubbles: true, cancelable: true, code: code, key: code });
            Object.defineProperty(ev, 'keyCode', { get: () => keyCode });
            Object.defineProperty(ev, 'which', { get: () => keyCode });
            document.dispatchEvent(ev);
        }

        function applyKeys(want) {
            const ks = KEYSETS[bot.keys];
            for (const k in ks) {
                if (want[k] && !bot.pressed[k]) { keyEvent('keydown', ks[k][0], ks[k][1]); bot.pressed[k] = true; }
                else if (!want[k] && bot.pressed[k]) { keyEvent('keyup', ks[k][0], ks[k][1]); bot.pressed[k] = false; }
            }
        }

        function releaseAll() {
            applyKeys({ left: false, right: false, up: false, down: false, heavy: false });
        }

        /* ================================================================ */
        /* DRAWING — trajectory lines & arrows inside the game world        */
        /* ================================================================ */

        // display-side smoothed copies of dbg.* so the overlay doesn't jitter
        // (control math keeps using the raw values)
        const disp = { objPath: null, mePath: null, goPath: null, aim: null, meVel: null, tgtVel: null, tgtId: null };

        function blendPath(prev, next, k) {
            if (!next) return null;
            if (!prev || Math.abs(prev.length - next.length) > next.length * 0.35) {
                return next.map(p => ({ x: p.x, y: p.y }));
            }
            const n = Math.min(prev.length, next.length);
            const out = new Array(next.length);
            for (let i = 0; i < n; i++) out[i] = { x: prev[i].x + (next[i].x - prev[i].x) * k, y: prev[i].y + (next[i].y - prev[i].y) * k };
            for (let i = n; i < next.length; i++) out[i] = { x: next[i].x, y: next[i].y };
            return out;
        }

        function blendPoint(prev, next, k, snapDist) {
            if (!next) return null;
            if (!prev || Math.hypot(next.x - prev.x, next.y - prev.y) > snapDist) return { x: next.x, y: next.y };
            return { x: prev.x + (next.x - prev.x) * k, y: prev.y + (next.y - prev.y) * k };
        }

        function drawArrow(g, x0, y0, x1, y1, color, alpha, thickness) {
            g.lineStyle(thickness, color, alpha);
            g.moveTo(x0, y0); g.lineTo(x1, y1);
            const len = Math.hypot(x1 - x0, y1 - y0);
            const hl = Math.min(7, len * 0.35);
            if (hl < 2) return;
            const ang = Math.atan2(y1 - y0, x1 - x0);
            g.moveTo(x1, y1); g.lineTo(x1 - hl * Math.cos(ang - 0.45), y1 - hl * Math.sin(ang - 0.45));
            g.moveTo(x1, y1); g.lineTo(x1 - hl * Math.cos(ang + 0.45), y1 - hl * Math.sin(ang + 0.45));
        }

        // small chevron sitting on the path, pointing along it
        function chevron(g, x, y, ang, color, alpha, thickness) {
            const s = 5;
            g.lineStyle(thickness, color, alpha);
            g.moveTo(x - s * Math.cos(ang - 0.5), y - s * Math.sin(ang - 0.5));
            g.lineTo(x, y);
            g.lineTo(x - s * Math.cos(ang + 0.5), y - s * Math.sin(ang + 0.5));
        }

        function drawPath(g, path, color, alpha, thickness, arrowEvery) {
            if (!path || path.length < 2) return;
            g.lineStyle(thickness, color, alpha);
            g.moveTo(path[0].x, path[0].y);
            for (let i = 1; i < path.length; i++) g.lineTo(path[i].x, path[i].y);
            for (let i = arrowEvery; i < path.length; i += arrowEvery) {
                const a = path[i - 1], b = path[i];
                chevron(g, b.x, b.y, Math.atan2(b.y - a.y, b.x - a.x), color, alpha, thickness);
            }
        }

        function draw() {
            if (!arcGraphics && scope.PIXI) arcGraphics = new scope.PIXI.Graphics();
            if (!gameWorld || !gameWorld.transform || !arcGraphics) return;
            if (arcGraphics.parent !== gameWorld) gameWorld.addChild(arcGraphics);
            arcGraphics.clear();
            if (!bot.enabled && !bot.debug) return;

            const g = arcGraphics;
            const me = myEnt();
            const showTgt = dbg.target && (dbg.targetKind !== 'player' || bot.showOthers);

            // smooth everything the eye tracks (snap when the target switches)
            if (dbg.targetId !== disp.tgtId) { disp.objPath = null; disp.tgtVel = null; disp.tgtId = dbg.targetId; }
            const K = 0.3;
            disp.objPath = blendPath(disp.objPath, showTgt ? dbg.objPath : null, K);
            disp.mePath = blendPath(disp.mePath, dbg.mePath, K);
            disp.goPath = blendPath(disp.goPath, dbg.goPath, K);
            disp.aim = blendPoint(disp.aim, dbg.aim, 0.25, 120);
            disp.meVel = me ? blendPoint(disp.meVel, { x: me.vx, y: me.vy }, K, 1e9) : null;
            disp.tgtVel = showTgt ? blendPoint(disp.tgtVel, { x: dbg.target.vx, y: dbg.target.vy }, K, 1e9) : null;

            drawPath(g, disp.objPath, COLORS.objPath, 0.85, 2.5, 12);
            drawPath(g, disp.mePath, COLORS.mePath, 0.6, 2, 15);
            drawPath(g, disp.goPath, COLORS.goPath, 0.55, 2, 15);

            // velocity arrows (green = me, yellow = target), Bluemax style
            if (me && disp.meVel) drawArrow(g, me.x, me.y, me.x + disp.meVel.x * 0.12, me.y + disp.meVel.y * 0.12, COLORS.meVel, 0.9, 2.5);
            if (showTgt && disp.tgtVel) drawArrow(g, dbg.target.x, dbg.target.y, dbg.target.x + disp.tgtVel.x * 0.12, dbg.target.y + disp.tgtVel.y * 0.12, COLORS.objVel, 0.9, 2.5);

            // aim point: gold crosshair (red when in fall-danger)
            if (disp.aim) {
                const c = dbg.danger ? COLORS.danger : COLORS.aim;
                g.lineStyle(2, c, 0.95);
                g.drawCircle(disp.aim.x, disp.aim.y, 5);
                g.moveTo(disp.aim.x - 9, disp.aim.y); g.lineTo(disp.aim.x - 3, disp.aim.y);
                g.moveTo(disp.aim.x + 3, disp.aim.y); g.lineTo(disp.aim.x + 9, disp.aim.y);
                g.moveTo(disp.aim.x, disp.aim.y - 9); g.lineTo(disp.aim.x, disp.aim.y - 3);
                g.moveTo(disp.aim.x, disp.aim.y + 3); g.lineTo(disp.aim.x, disp.aim.y + 9);
            }

            // detected platform surfaces (debug only) — red = death platform
            if (bot.debug && dbg.platforms) {
                for (const p of dbg.platforms) {
                    g.lineStyle(1.5, p.deadly ? COLORS.danger : COLORS.plat, p.deadly ? 0.8 : 0.5);
                    g.moveTo(p.x0, p.y0); g.lineTo(p.x1, p.y0);
                    if (p.deadly) { g.moveTo(p.x0, p.y0); g.lineTo(p.x1, p.y1); g.moveTo(p.x1, p.y0); g.lineTo(p.x0, p.y1); }
                }
            }
        }

        /* ================================================================ */
        /* RENDER LOOP HOOK                                                 */
        /* ================================================================ */

        const originalRAF = scope.requestAnimationFrame;
        scope.requestAnimationFrame = function (callback) {
            try {
                const now = performance.now();
                scanWorld(now);
                applyHides();
                if (now - lastThink >= 1000 / 30) { lastThink = now; think(now); }
                draw();
                drawEsp();
            } catch (e) { /* never break the game's render loop */ }
            return originalRAF.call(scope, function (t) {
                let r;
                try { r = callback(t); } finally { try { applyHides(); } catch (e) {} }
                return r;
            });
        };

        /* ================================================================ */
        /* CHAT — commands in, gold [AI] feedback out                       */
        /* ================================================================ */

        const CHAT_INPUTS = { newbonklobby_chat_input: 1, ingamechatinputtext: 1 };

        document.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' && e.keyCode !== 13) return;
            const t = e.target;
            if (!t || !CHAT_INPUTS[t.id]) return;
            const v = (t.value || '').trim();
            if (!/^\/bot\b/i.test(v)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            t.value = '';
            handleCommand(v);
        }, true);

        function handleCommand(raw) {
            const parts = raw.split(/\s+/).slice(1);
            const cmd = (parts[0] || 'status').toLowerCase();
            const arg = (parts[1] || '');

            switch (cmd) {
                case 'on':
                    bot.enabled = true;
                    bot.wasInRound = false;
                    resolveUserName();
                    chatFeedback('enabled — ' + bot.strategy + ' strategy, mode: ' + bot.mode + '. /bot off to stop.');
                    if (!gameWorld) chatFeedback('no round detected yet; I will lock on when one starts.');
                    break;
                case 'off':
                    bot.enabled = false;
                    releaseAll();
                    applyGameModeAssists(performance.now(), true);
                    dbg.objPath = dbg.mePath = dbg.goPath = dbg.aim = null;
                    chatFeedback('disabled.');
                    break;
                case 'status': {
                    const me = myEnt();
                    const deadlyN = dbg.platforms ? dbg.platforms.filter(p => p.deadly).length : 0;
                    chatFeedback('state: ' + (bot.enabled ? 'ON' : 'OFF')
                        + ' | mode: ' + bot.mode
                        + ' | game: ' + (bot.gameMode || 'detecting')
                        + ' | strategy: ' + bot.strategy
                        + ' | priority: survival'
                        + ' | name: ' + (myUserName || '?')
                        + ' | world: ' + (gameWorld ? 'locked' : 'not found')
                        + ' | map: ' + (bot.map ? ('"' + bot.map.name + '"' + (bot.mapAligned ? ' aligned' : ' (aligning…)')) : 'visual only'));
                    chatFeedback('physics: g=' + bot.gravity.toFixed(0) + 'px/s²'
                        + ', thrust=' + bot.accelX.toFixed(0) + 'px/s²'
                        + ', fallback bounce=' + Math.round(bot.restitution * 100) + '%' + (bot.restSamples.length >= 3 ? ' (measured)' : ' (default)')
                        + ', platforms=' + (dbg.platforms ? dbg.platforms.length : 0) + ' (' + deadlyN + ' death)'
                        + ', visual=' + (dbg.visualPlatforms || 0) + '/' + (dbg.platformRenderables || 0) + ' renderables'
                        + ', survival-lock=' + (dbg.survivalLock ? (dbg.survivalReason || 'on') : 'off')
                        + ', ram-threat=' + (dbg.ramThreat ? dbg.ramThreat.time.toFixed(2) + 's' : 'none')
                        + ', kill-line=screen bottom'
                        + (me ? (', me=(' + me.x.toFixed(0) + ',' + me.y.toFixed(0) + ')') : ', not in round'));
                    break;
                }
                case 'strategy': {
                    const a = arg.toLowerCase();
                    if (STRATEGIES[a]) {
                        bot.strategy = a;
                        chatFeedback('strategy: ' + a + (a === 'safe'
                            ? ' — maximum platform security; defensive bracing only.'
                            : a === 'aggressive'
                                ? ' — tighter margins, player-first targeting, survivable gap attacks.'
                                : ' — survival-first with measured targeting and anti-ram counters.'));
                    } else chatFeedback('usage: /bot strategy aggressive|balanced|safe');
                    break;
                }
                case 'mode': {
                    const a = arg.toLowerCase();
                    if (a === 'auto' || a === 'ball' || a === 'player') {
                        bot.mode = a;
                        chatFeedback('target mode: ' + a + (a === 'ball' ? ' (moving map objects only)' : a === 'player' ? ' (other players only)' : ' (target priority follows the active strategy)'));
                    } else chatFeedback('usage: /bot mode auto|ball|player');
                    break;
                }
                case 'gamemode': {
                    const a = arg.toLowerCase();
                    if (a === 'arrows' || a === 'grapple' || a === 'classic') {
                        bot.gameMode = a; bot.gameModeLocked = true;
                        chatFeedback('game mode forced: ' + a + ' (auto-detect off).');
                    } else if (a === 'auto') {
                        bot.gameMode = null; bot.gameModeLocked = false;
                        chatFeedback('game mode: auto-detect.');
                    } else chatFeedback('usage: /bot gamemode arrows|grapple|classic|auto');
                    break;
                }
                case 'keys': {
                    const a = arg.toLowerCase();
                    if (KEYSETS[a]) { bot.keys = a; releaseAll(); chatFeedback('sending ' + a + ' keys — make sure your bonk controls match.'); }
                    else chatFeedback('usage: /bot keys arrows|wasd');
                    break;
                }
                case 'debug':
                    bot.debug = !bot.debug;
                    chatFeedback('trajectory overlay ' + (bot.debug ? 'ON — magenta: object path, cyan: my drift, red: my thrust path, gold: aim, green/yellow: velocity arrows' : 'OFF'));
                    break;
                case 'others': {
                    const a = arg.toLowerCase();
                    if (a === 'on') bot.showOthers = true;
                    else if (a === 'off') bot.showOthers = false;
                    else bot.showOthers = !bot.showOthers;
                    chatFeedback('arrows for other players: ' + (bot.showOthers ? 'ON' : 'OFF') + ' (shown when a player is the chase target)');
                    break;
                }
                case 'name':
                    if (arg) { myUserName = parts.slice(1).join(' '); chatFeedback('username forced to "' + myUserName + '" — will re-lock next round.'); }
                    else chatFeedback('my username: ' + (myUserName || 'unknown — set with /bot name <yourname>'));
                    break;
                case 'help':
                default:
                    chatFeedback('commands: /bot on · /bot off · /bot status · /bot strategy aggressive|balanced|safe · /bot mode auto|ball|player · /bot others on|off · /bot keys arrows|wasd · /bot debug · /bot name <n>');
            }
        }

        function chatFeedback(msg) {
            log(msg);
            const lobby = document.getElementById('newbonklobby_chat_content');
            if (lobby) appendChatRow(lobby, msg);
            const ig = document.getElementById('ingamechatcontent');
            if (ig) {
                appendChatRow(ig, msg);
                const box = document.getElementById('ingamechatbox');
                if (box) { // bonk fades this out; nudge it visible so feedback is seen
                    box.style.opacity = '1';
                    box.style.visibility = 'visible';
                    clearTimeout(chatFeedback._t);
                    chatFeedback._t = setTimeout(() => { box.style.opacity = ''; box.style.visibility = ''; }, 3500);
                }
            }
        }

        function appendChatRow(container, msg) {
            try {
                const row = document.createElement('div');
                row.style.cssText = 'color:#e6b400;font-weight:bold;font-family:futurept_b1,Arial,sans-serif;padding:1px 4px;';
                row.textContent = '[AI] ' + msg;
                container.appendChild(row);
                container.scrollTop = container.scrollHeight;
                return true;
            } catch (e) { return false; }
        }

        /* ================================================================ */
        /* BOOT                                                             */
        /* ================================================================ */

        const boot = setInterval(() => {
            if (scope.PIXI && scope.PIXI.Graphics) {
                clearInterval(boot);
                hookPixi();
                log('loaded. Type /bot help in chat.');
            }
        }, 500);

        /* ==== v3.3 menu integration: command exposure, ESP, hides ==== */
        scope.__bonkMenuAi = {
            run: handleCommand,
            state: function () { return !!bot.enabled; },
            say: chatFeedback,
            gameMode: function (v) {
                if (v === undefined) return bot.gameMode || null;
                if (v === 'auto' || v === '' || v === null) { bot.gameMode = null; bot.gameModeLocked = false; }
                else { bot.gameMode = String(v).toLowerCase(); bot.gameModeLocked = true; }
                return bot.gameMode;
            },
            tick: function () { try { think(performance.now()); return true; } catch (e) { return 'ERR ' + e.message; } },
            info: function () {
                return {
                    on: !!bot.enabled,
                    tgt: (dbg.targetId === undefined ? null : dbg.targetId),
                    kind: dbg.targetKind || null,
                    danger: !!dbg.danger,
                    lock: !!dbg.survivalLock,
                    reason: dbg.survivalReason || null,
                    safety: bot.lastSafety || null,
                    want: bot.lastWant || null,
                    mode: bot.mode,
                    strategy: bot.strategy,
                    me: bot.lastMe || null,
                    deathY: (bot.lastDeathY === undefined ? null : Math.round(bot.lastDeathY)),
                    nEnt: ents.size,
                    nPlayer: (function () {
                        let n = 0;
                        for (const e of ents.values()) if (e.isPlayer) n++;
                        return n;
                    })(),
                    pressed: bot.pressed ? {
                        left: !!bot.pressed.left, right: !!bot.pressed.right,
                        up: !!bot.pressed.up, down: !!bot.pressed.down,
                        heavy: !!bot.pressed.heavy
                    } : null,
                    hasPlayer: (function () {
                        try { return !!nearestPlayer(); } catch (e) { return 'err'; }
                    })(),
                    hasObject: (function () {
                        try { return !!nearestObject(); } catch (e) { return 'err'; }
                    })(),
                    proj: dbg.projThreat
                        ? { t: Math.round(dbg.projThreat.t * 100) / 100,
                            d: Math.round(dbg.projThreat.distance) }
                        : null
                };
            }
        };
        window.__stEsp = window.__stEsp || { lines: false, rings: false, names: false, hitbox: false, vectors: false, deathline: false, arrowpath: false };
        window.__stHideNames = window.__stHideNames || [];
        const stHidden = new Set();

        function stHiddenNames() {
            const hides = window.__stHideNames;
            return (hides && hides.length) ? hides : null;
        }

        function applyHides() {
            try {
                const hides = stHiddenNames();
                for (const e of ents.values()) {
                    if (!e.isPlayer || !e.obj || !e.name) continue;
                    const nm = e.name.toLowerCase();
                    let hide = false;
                    if (hides) { for (let i = 0; i < hides.length; i++) { if (nm === hides[i] || nm.indexOf(hides[i]) >= 0) { hide = true; break; } } }
                    if (hide) { e.obj.visible = false; stHidden.add(e.obj); }
                    else if (stHidden.has(e.obj)) { if (e.obj.parent) e.obj.visible = true; stHidden.delete(e.obj); }
                }
                for (const obj of [...stHidden]) {
                    if (!obj._bonkId || !ents.has(obj._bonkId)) { if (obj.parent) obj.visible = true; stHidden.delete(obj); }
                }
            } catch (err) {}
        }

        function stHsv(h) {
            const c = 1, x = c * (1 - Math.abs((h / 60) % 2 - 1));
            let r = 0, g2 = 0, b = 0;
            if (h < 60) { r = c; g2 = x; } else if (h < 120) { r = x; g2 = c; } else if (h < 180) { g2 = c; b = x; } else if (h < 240) { g2 = x; b = c; } else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
            return (Math.round(r * 255) << 16) | (Math.round(g2 * 255) << 8) | Math.round(b * 255);
        }

        function drawEsp() {
            try {
                const st = window.__stEsp;
                if (!st || !arcGraphics || !gameWorld || !scope.PIXI) return;
                const hides = stHiddenNames();
                const anyOn = st.lines || st.rings || st.names || st.hitbox || st.vectors || st.deathline || st.arrowpath;
                if (!anyOn && !hides) return;
                const g = arcGraphics;
                const me = myEnt();
                const R = currentPPM;
                if (st.deathline) {
                    try {
                        const dy = computeDeathY(getPlatforms());
                        if (Number.isFinite(dy)) { g.lineStyle(2, 0xff4444, 0.8); g.moveTo(-4000, dy); g.lineTo(4000, dy); }
                    } catch (e) {}
                }
                const players = [];
                let nearest = null, nearestD = Infinity;
                for (const e of ents.values()) {
                    if (!e.isPlayer || !e.obj) continue;
                    players.push(e);
                    if (!me || e === me) continue;
                    const d = Math.hypot(e.x - me.x, e.y - me.y);
                    if (d < nearestD) { nearestD = d; nearest = e; }
                }
                const isHiddenName = e => {
                    if (!hides || !e.name) return false;
                    const nm = e.name.toLowerCase();
                    for (let i = 0; i < hides.length; i++) { if (nm === hides[i] || nm.indexOf(hides[i]) >= 0) return true; }
                    return false;
                };
                if (me && st.hitbox) { g.lineStyle(2, stHsv((frameCount * 6) % 360), 0.9); g.drawCircle(me.x, me.y, R); }
                for (const e of players) {
                    if (e === me) continue;
                    const isNear = e === nearest;
                    const hidden = isHiddenName(e);
                    if (st.rings) { g.lineStyle(2, isNear ? 0x44ff66 : 0xff5555, 0.85); g.drawCircle(e.x, e.y, R); }
                    if (st.lines && me) { g.lineStyle(isNear ? 2.5 : 1.2, isNear ? 0x44ff66 : 0xff5555, isNear ? 0.8 : 0.45); g.moveTo(me.x, me.y); g.lineTo(e.x, e.y); }
                    if (st.vectors) { g.lineStyle(1.5, 0x66ccff, 0.8); g.moveTo(e.x, e.y); g.lineTo(e.x + e.vx * 0.12, e.y + e.vy * 0.12); }
                    if (hidden) { g.lineStyle(0, 0x000000, 0); g.beginFill(0xffffff, 0.95); g.drawCircle(e.x, e.y, R); g.endFill(); }
                    if (st.names) {
                        if (!e._stLabel && scope.PIXI.Text) {
                            try {
                                e._stLabel = new scope.PIXI.Text('', { font: 'bold 11px Arial', fill: 0xffffff });
                                if (e._stLabel.anchor) e._stLabel.anchor.set(0.5, 1);
                                e._stLabel._stSkip = true;
                                gameWorld.addChild(e._stLabel);
                            } catch (err) { e._stLabel = null; }
                        }
                        if (e._stLabel) {
                            e._stLabel.text = (e.name || '?');
                            e._stLabel.visible = !hidden;
                            e._stLabel.position.set(e.x, e.y - R * 1.6);
                        }
                    } else if (e._stLabel) e._stLabel.visible = false;
                }
                if (st.vectors && me) { g.lineStyle(1.5, 0x66ff99, 0.8); g.moveTo(me.x, me.y); g.lineTo(me.x + me.vx * 0.12, me.y + me.vy * 0.12); }
                if (st.arrowpath && me && window.__stArrow && Number.isFinite(window.__stArrow.da)) {
                    const ang = window.__stArrow.da * Math.PI / 180;
                    const gAcc = (bot.gravity && bot.gravity > 100) ? bot.gravity : 350;
                    let ax = me.x, ay = me.y;
                    let axv = Math.cos(ang) * 750, ayv = Math.sin(ang) * 750;
                    g.lineStyle(2, 0xffe567, 0.85);
                    g.moveTo(ax, ay);
                    for (let i = 0; i < 45; i++) {
                        const dt = 1 / 30;
                        ax += axv * dt; ay += ayv * dt; ayv += gAcc * dt;
                        g.lineTo(ax, ay);
                    }
                }
            } catch (e) {}
        }

    });
})();

}

/*
 * Harvest sources (all MIT unless noted):
 *  - bonkRL (pixel melt)   : appendChild alpha2s source-patch loader, Proxy
 *                            capture regexes, getInputs override, getLSID,
 *                            .bonkweb model format (GreasyFork 594202)
 *  - BonkLIB (FeiFei et al): stepEvent patch string `return z0M[720];`
 *                            (GreasyFork 508104) — VERIFIED present once in
 *                            our alpha2s snapshot (Dec 2026)
 *  - Bonk Cheat Client     : HeavyBot motion-history predictor + AutoGrapple
 *                            retract-on-collision (GreasyFork 582563)
 *  - Code Injector         : the appendChild/alpha2s.js interception concept
 *                            (GreasyFork 433861)
 *  - Bonk Toolkit (Meleko) : state-snapshot transform / physics-playground
 *                            concept (GreasyFork 587995, MIT)
 *  - bonk.io quick chats   : hold-key quick-chat wheel concept (zeloo,
 *                            GreasyFork 595135, MIT)
 *  - Bonk.io Rainbow Name  : style-packet protocol shape
 *                            42[4,{"type":"style",from,style:[r,g,b]}]
 *                            (Greninja9257, GreasyFork 585320 — protocol
 *                            observation only, no code copied)
 *  - Bonk.io Aimbot (ethyr): self-improving per-shot aim calibration concept
 *                            (GreasyFork 594206 — concept only)
 *  - Greg's contact-tap    : tap Space when balls touch (GreasyFork 610081 —
 *                            concept only)
 *  - Remove Round Limit    : rounds-clamp bypass concept (GreasyFork 573807);
 *                            implemented as a rounds PACKET instead of a
 *                            fragile source regex (vocabulary via pybonk)
 *  - kookywarrior/all-bonkio-scripts (GitHub): the 2024-04-10 alpha2s
 *                            snapshot was used to VERIFY the gravity
 *                            create/reset anchors used by patch() phase 3.5
 *
 * Vetting: all source-patch anchors/regexes were tested against the local
 * alpha2s.js copy before use (see HARVEST.md).
 */
(function () {
  'use strict';
  if (window.__bonkPowerInstalled) return;
  window.__bonkPowerInstalled = true;

  const power = {
    hooked: { physics: false, input: false, network: false, step: false, patch: false },
    state: null,       // last physics state (LIVE reference — read-only!)
    inputs: null,      // last per-player input snapshot (LIVE reference)
    settings: null,    // last settings (contains .mo = mode)
    net: null,         // networkEngine instance (getLSID -> my id)
    buttons: null,     // when an object: merged over real inputs (null = passthrough)
    _listeners: [],
    _hist: new Map(),  // motion history for the collision predictor
    _stepWrapped: false,

    onStep(cb) { this._listeners.push(cb); return cb; },
    getState() { return this.state; },
    getSettings() { return this.settings; },
    getMe() {
      try { return this.net && typeof this.net.getLSID === 'function' ? this.net.getLSID() : null; }
      catch (e) { return null; }
    },
    /** Direct button injection: {left,right,up,down,action,action2} booleans.
     *  Pass null to release back to normal input. */
    setButtons(obj) { this.buttons = obj ? { ...obj } : null; },
    releaseButtons() { this.buttons = null; },

    _capture(name, value) {
      try {
        if (name === 'PhysicsClass' && value && value.prototype && !this._stepWrapped) {
          const oldStep = value.prototype.step;
          const self = this;
          value.prototype.step = function (...args) {
            power.physicsInstance = this;
            const out = oldStep.apply(this, args);
            try { self._fire(args[1], out, args[4]); } catch (e) { /* keep game alive */ }
            return out;
          };
          this._stepWrapped = true;
          this.hooked.physics = true;
          this.hooked.patch = true;
        } else if (name === 'inputHandler' && value && value.prototype) {
          const oldGI = value.prototype.getInputs;
          const self = this;
          value.prototype.getInputs = function (...args) {
            const r = oldGI.apply(this, args);
            if (!self.buttons) return r;
            try { return Object.assign({}, r, self.buttons); } catch (e) { return r; }
          };
          this.hooked.input = true;
          this.hooked.patch = true;
        } else if (name === 'networkEngine') {
          this.net = value;
          this.hooked.network = true;
          this.hooked.patch = true;
        }
        console.log('[bonk-power] captured', name, '->', this.hooked);
      } catch (e) {
        console.warn('[bonk-power] capture failed', name, e);
      }
    },

    _fire(inputState, state, settings) {
      this.inputs = inputState;
      this.state = state;
      this.settings = settings;
      if (this._listeners.length) {
        for (let i = 0; i < this._listeners.length; i++) {
          try { this._listeners[i](state, inputState, settings); } catch (e) { /* ignore */ }
        }
      }
    },

    /* ---- harvested: HeavyBot collision predictor (Bonk Cheat Client) ----
     * Motion-history deltas per disc; predicts next-tick distance under both
     * constant-velocity and constant-acceleration assumptions; triggers when
     * either enters `radius`. Returns true when a hit is imminent. */
    predictCollision(radius = 2.0, tps = 30) {
      const state = this.state;
      if (!state || !state.discs || !state.players) return false;
      const myId = this.getMe();
      if (myId == null || !state.discs[myId]) return false;
      const me = state.discs[myId];
      const mx = me.x ?? 0, my = me.y ?? 0;
      const mxv = me.xv ?? (me.lv ? me.lv[0] : 0), myv = me.yv ?? (me.lv ? me.lv[1] : 0);
      const hist = this._hist;
      const myH = hist.get('me') || { xv: mxv, yv: myv };
      const myDvx = mxv - myH.xv, myDvy = myv - myH.yv;
      let hit = false;
      const ids = state.players ? Object.keys(state.players) : Object.keys(state.discs);
      for (const k of ids) {
        const id = String(k);
        if (id === String(myId)) continue;
        const d = state.discs[k];
        if (!d) continue;
        const ex = d.x ?? 0, ey = d.y ?? 0;
        const exv = d.xv ?? (d.lv ? d.lv[0] : 0), eyv = d.yv ?? (d.lv ? d.lv[1] : 0);
        const h = hist.get(id) || { xv: exv, yv: eyv };
        const dvx = exv - h.xv, dvy = eyv - h.yv;
        const dist = Math.hypot(mx - ex, my - ey);
        if (dist <= radius) { hit = true; }
        else {
          const i1 = Math.hypot((mx + mxv / tps) - (ex + exv / tps), (my + myv / tps) - (ey + eyv / tps));
          const a1 = Math.hypot((mx + (mxv + myDvx) / tps) - (ex + (exv + dvx) / tps),
                               (my + (myv + myDvy) / tps) - (ey + (eyv + dvy) / tps));
          if (i1 <= radius || a1 <= radius) hit = true;
        }
        hist.set(id, { xv: exv, yv: eyv });
      }
      hist.set('me', { xv: mxv, yv: myv });
      return hit;
    },

    /* ---- harvested: AutoGrapple policy (Bonk Cheat Client) ----
     * Hold grapple normally; RETRACT the moment a collision is incoming. */
    grappleShouldHold(wantGrapple) {
      if (!wantGrapple) return false;
      return !this.predictCollision();
    },
  };

  window.__bonkPower = power;

  /* ================= source patch (alpha2s at load) ================= */
  // bonkRL's capture regexes — all three VERIFIED to match our alpha2s.js
  const PHYSICS_CLASS = /[{};\n]([A-Za-z$_])\[.{0,100}\]=\{discs:/;
  const INPUT_HANDLER = /Date.{0,100}new ([^(]+).{0,100}\$\(document/;
  const NETWORK_ENGINE = /function ([^)]*)\([^)]{11}\).{0,8000}reconnection:false/;
  const INJECT_ANCHOR = /(\}+(\)+)?;?)(function .{5,8}\(\)\{retur|$)/;
  // BonkLIB stepEvent anchor — VERIFIED present exactly once in our alpha2s.js
  const STEP_EVENT_ORG = 'return z0M[720];';

  function patchGameSource(code) {
    let patched = code;
    // 1) instance capture via Proxy (bonkRL)
    const physics = PHYSICS_CLASS.exec(code) && PHYSICS_CLASS.exec(code)[1];
    const input = INPUT_HANDLER.exec(code) && INPUT_HANDLER.exec(code)[1];
    const network = NETWORK_ENGINE.exec(code) && NETWORK_ENGINE.exec(code)[1];
    if (physics && input && network) {
      const cap = (name, cls) =>
        `${cls}=new Proxy(${cls},{construct(t,a){const i=new t(...a);` +
        `window.__bonkPower._capture("${name}",i);return i;}});`;
      const hook = `window.__bonkPower._capture("PhysicsClass",${physics});` +
                   cap('inputHandler', input) + cap('networkEngine', network);
      const out = patched.replace(INJECT_ANCHOR, `${hook}$1$3`);
      if (out !== patched) patched = out;
    } else {
      console.warn('[bonk-power] capture regex miss', { physics, input, network });
    }
    // 2) stepEvent fallback/extra (BonkLIB) — fires even if Proxy capture fails
    if (patched.includes(STEP_EVENT_ORG)) {
      patched = patched.replace(STEP_EVENT_ORG,
        `try{if(window.__bonkPower){window.__bonkPower._fire(z0M[0][0],z0M[720],null);}}catch(_e){}\n` +
        `return z0M[720];`);
      power.hooked.step = true;
    } else {
      console.warn('[bonk-power] stepEvent anchor missing');
    }
    power.hooked.patch = true;
    return patched;
  }

  function runAllInjectors(code) {
    let out = code;
    const list = Array.isArray(window.bonkCodeInjectors) && window.bonkCodeInjectors.length
      ? [...window.bonkCodeInjectors] : [patchGameSource];
    for (const inj of list) {
      try { out = inj(out); }
      catch (e) { console.warn('[bonk-power] injector failed, continuing', e); }
    }
    return out;
  }

  function installLoader() {
    // Code Injector technique: take over the alpha2s script element, run the
    // SHARED registry (menu's injectors + ours) on the fetched source, then
    // execute via textContent + synthetic load. Wraps whatever hooks the menu
    // installed first (we init after it). On any failure, restore src and
    // defer — the menu's own loader then gets its chance.
    for (const m of ['appendChild', 'insertBefore']) {
      const orig = Node.prototype[m];
      Node.prototype[m] = function (node, ...rest) {
        if (!(node instanceof HTMLScriptElement)) return orig.call(this, node, ...rest);
        const src = String(node.src || '');
        if (!/\/alpha2s\.js(?:[?#]|$)/.test(src)) return orig.call(this, node, ...rest);
        node.removeAttribute('src');
        fetch(src)
          .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
          .then((text) => {
            let out = text;
            try { out = runAllInjectors(text); }
            catch (e) { console.warn('[bonk-power] registry threw, loading vanilla', e); out = text; }
            node.textContent = out;
            node.dispatchEvent(new Event('load'));
            orig.call(this, node, ...rest);
          })
          .catch((e) => {
            console.warn('[bonk-power] fetch failed, deferring to menu loader', e);
            node.src = src;
            orig.call(this, node, ...rest);
          });
        return node;
      };
    }
  }

  power._patch = patchGameSource; // exposed for offline testing

  if (Array.isArray(window.bonkCodeInjectors)) {
    window.bonkCodeInjectors.push(patchGameSource);
    console.log('[bonk-power] registered in bonkCodeInjectors (count=' +
                window.bonkCodeInjectors.length + ')');
  }
  installLoader();
  console.log('[bonk-power] installed');
})();

/* ═══ Unified tail: protocol layer + room automation ═══
   Protocol event ids follow pybonk (MIT, (c) 2025 Fenek — event vocabulary
   reused under MIT). Automation features follow Bonk Host's behaviour,
   reimplemented from scratch (that script shows no license on GreasyFork). */
(function () {
  'use strict';
  var B = window.__stBridge;
  if (!B) return;
  var mod = B.mod, box = B.box;
  function say(m) { try { if (B.say) B.say(m); else if (mod) mod.status = m; } catch (_) {} }
  function upStatus(el, m) { try { if (el) el.textContent = m; } catch (_) {} }

  /* ---------------- protocol layer (window.__bonkProto) ---------------- */
  var NAMES = { 1:'ping', 6:'team', 7:'team_lock', 10:'message', 16:'ready',
    20:'mode', 21:'rounds', 23:'map', 32:'teams_toggle', 33:'record', 38:'xp',
    44:'tab', 50:'leave', 52:'room_name', 53:'room_password' };
  var proto = window.__bonkProto = {
    _ws: null, _h: {}, NAMES: NAMES,
    on: function (num, cb) { num = Number(num); (this._h[num] = this._h[num] || []).push(cb); return cb; },
    off: function (num, cb) { var a = this._h[Number(num)]; if (a) { var i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); } },
    _fire: function (num, payload, dir) {
      var a = this._h[Number(num)]; if (!a) return;
      for (var i = 0; i < a.length; i++) { try { a[i](payload, Number(num), dir); } catch (_) {} }
    },
    send: function (num, payload) {
      var frame = '42' + JSON.stringify(payload === undefined ? [num] : [num, payload]);
      var ws = this._ws;
      if (ws && ws.readyState === 1) {
        try {
          ws.send(frame);
          this._fire(num, payload, 'out');
          return true;
        } catch (_) {}
      }
      if (this._pollUrl) {
        try {
          var xhr = new XMLHttpRequest();
          xhr.open('POST', this._pollUrl, true);
          xhr.send(frame);
          this._fire(num, payload, 'out');
          this._transport = 'polling';
          return true;
        } catch (_) {}
      }
      return false;
    },
    sendChat: function (msg) { return this.send(10, { message: String(msg) }); },
    setRounds: function (w) { return this.send(21, { w: Number(w) || 1 }); },
    setMode: function (ga, mo) { return this.send(20, { ga: String(ga || ''), mo: String(mo || '') }); },
    setMap: function (b64) { return this.send(23, { m: String(b64) }); },
    rename: function (n) { return this.send(52, { newName: String(n) }); },
    setPassword: function (p) { return this.send(53, { newPass: String(p) }); },
    ready: function (flag) { return this.send(16, { ready: !!flag }); },
    setTeam: function (team) { return this.send(6, { targetTeam: Number(team) || 0 }); },
    setTeamLock: function (flag) { return this.send(7, { teamLock: !!flag }); },
    setTeams: function (flag) { return this.send(32, { t: !!flag }); },
    setTab: function (flag) { return this.send(44, { out: !!flag }); },
    ping: function (id) { return this.send(1, { id: Number(id) || 0 }); },
    startRound: function () {
      try {
        var el = document.querySelector('#newbonklobby_startbutton');
        if (el) { el.click(); return true; }
        if (window.jQuery) { window.jQuery('#newbonklobby_startbutton').trigger('click'); return true; }
      } catch (_) {}
      return false;
    },
    _engine: function () {
      try {
        var p = window.__bonkPower; if (!p) return null;
        if (p.net) return p.net;                       // power captures networkEngine here
        if (p.networkEngine) return p.networkEngine;
        if (p.registry && p.registry.networkEngine) return p.registry.networkEngine;
      } catch (_) {}
      return null;
    },
    banPlayer: function (id) {
      var target = Number(id);
      var ne = this._engine();
      try {
        if (!this.isHost() || !Number.isInteger(target) || target < 0 || target === mod.myId) return false;
        if (ne && typeof ne.banPlayer === 'function') { ne.banPlayer(target); return true; }
      } catch (_) {}
      return false;
    },
    kickPlayer: function (id) {
      var target = Number(id);
      var ne = this._engine();
      try {
        if (!this.isHost() || !Number.isInteger(target) || target < 0 || target === mod.myId) return false;
        if (ne && typeof ne.kickPlayer === 'function') { ne.kickPlayer(target); return true; }
      } catch (_) {}
      return false;
    },
    isHost: function () {
      try { return !!(mod && mod.hostId !== null && mod.hostId === mod.myId); } catch (_) { return false; }
    }
  };

  /* tap the socket.io websocket — outgoing 42[...] frames + incoming */
  try {
    var WS = window.WebSocket;
    if (WS && WS.prototype) {
      var origSend = WS.prototype.send;
      if (typeof origSend === 'function') {
        WS.prototype.send = function (data) {
          try {
            if (typeof data === 'string' && data.slice(0, 2) === '42') {
              if (!proto._ws || proto._ws.readyState > 1) proto._ws = this;
              var f = JSON.parse(data.slice(2));
              if (Array.isArray(f)) proto._fire(f[0], f[1], 'out');
            }
          } catch (_) {}
          return origSend.apply(this, arguments);
        };
      }
      var origAdd = WS.prototype.addEventListener;
      if (typeof origAdd === 'function') {
        WS.prototype.addEventListener = function (type, listener, opts) {
          if (type === 'message' && typeof listener === 'function') {
            var wrapped = function (ev) {
              try {
                var d = ev && ev.data;
                if (typeof d === 'string' && d.slice(0, 2) === '42') {
                  if (!proto._ws || proto._ws.readyState > 1) proto._ws = this;
                  var f = JSON.parse(d.slice(2));
                  if (Array.isArray(f)) proto._fire(f[0], f[1], 'in');
                }
              } catch (_) {}
              return listener.apply(this, arguments);
            };
            return origAdd.call(this, type, wrapped, opts);
          }
          return origAdd.call(this, type, listener, opts);
        };
      }
      try {
        var desc = Object.getOwnPropertyDescriptor(WS.prototype, 'onmessage');
        if (desc && desc.set && desc.get) {
          Object.defineProperty(WS.prototype, 'onmessage', {
            get: desc.get, configurable: true,
            set: function (fn) {
              var self = this;
              desc.set.call(this, function (ev) {
                try {
                  var d = ev && ev.data;
                  if (typeof d === 'string' && d.slice(0, 2) === '42') {
                    if (!proto._ws || proto._ws.readyState > 1) proto._ws = self;
                    var f = JSON.parse(d.slice(2));
                    if (Array.isArray(f)) proto._fire(f[0], f[1], 'in');
                  }
                } catch (_) {}
                return fn && fn.apply(this, arguments);
              });
            }
          });
        }
      } catch (_) {}
    }
  } catch (_) {}

  /* transport taps: websocket + XHR polling + fetch (socket.io fallbacks) */
  window.__sockLog = [];
  try { window.__tapInstalled = true; } catch (e) { window.__tapErr = String(e); }
  function __logSock(kind, url, extra) {
    try {
      window.__sockLog.push({ k: kind, u: String(url || '').slice(0, 150), x: String(extra || '').slice(0, 400) });
      if (window.__sockLog.length > 40) window.__sockLog.shift();
    } catch (_) {}
  }
  /* robust socket.io frame scanner: handles raw '42[...]', length-prefixed
     'N:42[...]', and marker variants like '422[18,...]' */
  function __scanFrames(text, cb) {
    if (typeof text !== 'string' || !text) return;
    var i = 0, n = text.length;
    while (i < n) {
      var ch = text.charAt(i);
      if (ch === '[') {
        var prev = i > 0 ? text.charAt(i - 1) : '';
        if (i === 0 || (prev >= '0' && prev <= '9')) {
          var depth = 0, inStr = false, esc = false, end = -1;
          for (var j = i; j < n; j++) {
            var c2 = text.charAt(j);
            if (inStr) {
              if (esc) esc = false;
              else if (c2 === '\\') esc = true;
              else if (c2 === '"') inStr = false;
            } else {
              if (c2 === '"') inStr = true;
              else if (c2 === '[') depth++;
              else if (c2 === ']') { depth--; if (depth === 0) { end = j; break; } }
            }
          }
          if (end === -1) { i++; continue; }
          try {
            var arr = JSON.parse(text.slice(i, end + 1));
            if (Array.isArray(arr) && typeof arr[0] === 'number') cb(arr[0], arr[1]);
          } catch (_) {}
          i = end + 1;
          continue;
        }
      }
      i++;
    }
  }
  window.__bonkFrames = __scanFrames;
  /* mirror the menu core's packet state updates when transport is polling */
  function __applyMenuFrame(packet, dir) {
    try {
      var mod = B.mod; if (!mod || !packet) return;
      var shim = proto._shim;
      if (!shim) {
        shim = proto._shim = {
          url: 'https://bonk.io/socket.io/',
          readyState: 1,
          send: function (d) {
            try {
              if (proto._ws && proto._ws.readyState === 1) { proto._ws.send(d); return; }
              if (proto._pollUrl) {
                var x = new XMLHttpRequest();
                x.open('POST', proto._pollUrl, true);
                x.send(typeof d === 'string' && /^\d+:/.test(d) ? d : (typeof d === 'string' ? d.length + ':' + d : d));
              }
            } catch (_) {}
          }
        };
      }
      if (dir === 'in') {
        if (mod.freeJoin && mod.freeJoin.onPacket) mod.freeJoin.onPacket(packet, shim);
        if (mod.roomEvent && [24, 29, 30, 40].indexOf(packet[0]) !== -1) {
          if (mod.log) mod.log('room event', packet[0]);
          mod.roomEvent(packet[0], packet);
        }
        if (packet[0] === 3 && Number.isInteger(packet[1]) && packet[1] >= 0) {
          mod.currentSocket = shim; mod.checkpoints = {};
          if (mod.log) mod.log('room joined', { player: packet[1], host: packet[2] });
          mod.myId = packet[1];
          mod.hostId = Number.isInteger(packet[2]) ? packet[2] : null;
          mod.state = null; mod.samples = [];
        }
        if (packet[0] === 41) {
          var id1 = packet[1] && packet[1].newHost;
          mod.hostId = Number.isInteger(id1) && id1 >= 0 ? id1 : null;
          mod.pending = null;
        }
        if (packet[0] === 6) {
          var id2 = packet[2];
          mod.hostId = Number.isInteger(id2) && id2 >= 0 ? id2 : null;
          mod.pending = null;
        }
      } else if (packet[0] === 12) {
        mod.currentSocket = shim;
        if (mod.freeJoin) { mod.freeJoin.roster = [{ team: 1 }]; if (mod.freeJoin.refresh) mod.freeJoin.refresh(); }
        if (mod.log) mod.log('room creation requested');
        mod.myId = 0; mod.hostId = 0; mod.state = null; mod.samples = [];
      }
      if ((packet[0] === 12 || packet[0] === 13) && dir === 'out') {
        try {
          var info = packet[1] || {};
          var nm = info.userName || info.guestName || null;
          if (nm && window.__stBridgeEx && window.__stBridgeEx.setName) window.__stBridgeEx.setName(nm);
        } catch (_) {}
      }
    } catch (_) {}
  }
  function __ingest(text, dir) {
    __scanFrames(text, function (num, payload) {
      proto._fire(num, payload, dir);
      __applyMenuFrame([num, payload], dir);
    });
  }
  try {
    var OWS = window.WebSocket;
    var WrapWS = function (url, prot) {
      try { __logSock('ws-open', url); } catch (_) {}
      return prot === undefined ? new OWS(url) : new OWS(url, prot);
    };
    WrapWS.prototype = OWS.prototype;
    WrapWS.CONNECTING = OWS.CONNECTING; WrapWS.OPEN = OWS.OPEN;
    WrapWS.CLOSING = OWS.CLOSING; WrapWS.CLOSED = OWS.CLOSED;
    window.WebSocket = WrapWS;
  } catch (_) {}
  try {
    var XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (mm, uu) {
      try {
        if (typeof uu === 'string' && uu.indexOf('socket.io') !== -1) { this.__bonkPoll = true; proto._pollUrl = uu; __logSock('xhr-open', uu); }
      } catch (_) {}
      return XO.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function (body) {
      if (this.__bonkPoll) {
        try {
          if (typeof body === 'string' && body.length) {
            __logSock('xhr-send', '', body.slice(0, 400));
            if (body.slice(0, 2) === '42' || /^\d+:4\d/.test(body) || /^\d+:\d*\[/.test(body)) {
              __ingest(body, 'out');
              proto._transport = 'polling';
            }
          }
        } catch (_) {}
        var selfX = this;
        if (!this.__bonkResp) {
          this.__bonkResp = true;
          var __onResp = function () {
            try {
              if (selfX.readyState !== 4 || selfX.__bonkDone) return;
              selfX.__bonkDone = true;
              var t = selfX.responseText || '';
              __logSock('xhr-rs4', '', selfX.status + ':' + t.slice(0, 400));
              var sm = t.match(/"sid"\s*:\s*"([^"]+)"/);
              if (sm) proto._sid = sm[1];
              __ingest(t, 'in');
            } catch (_) {}
          };
          this.addEventListener('readystatechange', __onResp);
          this.addEventListener('load', __onResp);
          this.addEventListener('error', function () { __logSock('xhr-error', '', selfX.status); });
          this.addEventListener('abort', function () { __logSock('xhr-abort', '', ''); });
        }
      }
      return XS.apply(this, arguments);
    };
  } catch (_) {}
  try {
    var OF = window.fetch;
    window.fetch = function (input, init) {
      var u = '';
      try { u = typeof input === 'string' ? input : (input && input.url) || ''; } catch (_) {}
      if (u.indexOf('socket.io') !== -1) {
        __logSock('fetch-open', u, init && init.method ? init.method : 'GET');
        try {
          if (init && typeof init.body === 'string' && init.body.length) {
            __logSock('fetch-send', '', init.body.slice(0, 400));
            if (init.body.slice(0, 2) === '42' || /^\d+:4\d/.test(init.body)) {
              __ingest(init.body, 'out');
              proto._transport = 'fetch';
            }
          }
        } catch (_) {}
        var p = OF.apply(this, arguments);
        return p.then(function (res) {
          try {
            res.clone().text().then(function (t) {
              __logSock('fetch-load', '', res.status + ':' + t.slice(0, 400));
              var sm = t.match(/"sid"\s*:\s*"([^"]+)"/);
              if (sm) proto._sid = sm[1];
              proto._pollUrl = u;
              __ingest(t, 'in');
            });
          } catch (_) {}
          return res;
        });
      }
      return OF.apply(this, arguments);
    };
  } catch (_) {}

  /* ---------------- room automation ---------------- */
  var auto = { start: false };
  function resolvePlayer(q) {
    q = String(q || '').trim();
    if (!q) return null;
    if (/^\d+$/.test(q)) return { id: Number(q), name: '#' + q };
    var lower = q.toLowerCase();
    try {
      var ents = B.getEnts && B.getEnts();
      if (ents && ents.values) {
        var it = ents.values(), step;
        while (!(step = it.next()).done) {
          var e = step.value;
          if (e && e.name && String(e.name).toLowerCase() === lower) {
            var id = (e.id !== undefined && e.id !== null) ? e.id
              : (e.playerId !== undefined && e.playerId !== null) ? e.playerId
              : (e.pid !== undefined && e.pid !== null) ? e.pid : null;
            return { id: id, name: e.name };
          }
        }
      }
    } catch (_) {}
    try {
      var roster = mod && mod.freeJoin && mod.freeJoin.roster;
      if (roster && mod.freeJoin.names) {
        for (var i = 0; i < mod.freeJoin.names.length; i++) {
          var n = mod.freeJoin.names[i];
          if (n && String(n).toLowerCase() === lower) return { id: i, name: n };
        }
      }
    } catch (_) {}
    return { id: null, name: q };
  }

  function injectAutomation() {
    try {
      var page = document.querySelector('[data-page="rooms"]');
      if (!page || document.getElementById('st-autostart')) return false;
      var wrap = document.createElement('div');
      wrap.style.cssText = 'margin-top:8px;padding:7px;border:1px solid #2c4756;background:#101d27aa;border-radius:5px';
      wrap.innerHTML = '<b style="font-size:11px;color:#9fd8ea">ROOM AUTOMATION</b>'
        + '<div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:5px">'
        + '<button id="st-autostart" type="button">Auto-start: off</button>'
        + '<button id="st-startnow" type="button">Start round</button>'
        + '</div>'
        + '<div style="display:flex;gap:5px;margin-top:5px;flex-wrap:wrap">'
        + '<input id="st-ban-name" type="text" placeholder="player name or id" style="width:150px;background:#17232a;color:#fff;border:1px solid #2c4756;border-radius:4px;padding:3px 5px">'
        + '<button id="st-ban-go" type="button">Ban</button>'
        + '<button id="st-kick-go" type="button">Kick</button>'
        + '</div>'
        + '<div style="display:flex;gap:5px;margin-top:5px;flex-wrap:wrap;align-items:center">'
        + '<label style="font-size:11px;color:#9fd8ea">Rounds <input id="st-lobby-rounds" type="number" min="1" max="999" value="10" style="width:58px;background:#17232a;color:#fff;border:1px solid #2c4756;border-radius:4px;padding:3px 5px"></label>'
        + '<button id="st-lobby-rounds-set" type="button">Set rounds</button>'
        + '<button id="st-lobby-teamlock" type="button">Team lock: off</button>'
        + '<button id="st-lobby-teams" type="button">Teams: off</button>'
        + '</div>'
        + '<div style="display:flex;gap:5px;margin-top:5px;flex-wrap:wrap;align-items:center">'
        + '<input id="st-lobby-name" type="text" placeholder="new room name" maxlength="30" style="width:150px;background:#17232a;color:#fff;border:1px solid #2c4756;border-radius:4px;padding:3px 5px">'
        + '<button id="st-lobby-rename" type="button">Rename room</button>'
        + '</div>'
        + '<p id="st-auto-status" style="margin:5px 0 0;font:11px monospace;color:#bfd0d8">automation idle</p>';
      page.appendChild(wrap);
      var st = wrap.querySelector('#st-auto-status');
      wrap.querySelector('#st-autostart').onclick = function (e) {
        auto.start = !auto.start;
        e.currentTarget.textContent = 'Auto-start: ' + (auto.start ? 'on' : 'off');
        upStatus(st, auto.start ? 'auto-start armed — fires while the lobby start button is live' : 'automation idle');
        try { if (mod) mod.status = auto.start ? 'Auto-start armed (host lobby only).' : 'Auto-start off.'; if (B.update) B.update(); } catch (_) {}
      };
      wrap.querySelector('#st-startnow').onclick = function () {
        say(proto.startRound() ? 'start round clicked' : 'start button not found');
      };
      function doAction(kind) {
        var input = wrap.querySelector('#st-ban-name');
        var p = resolvePlayer(input && input.value);
        if (!p) { upStatus(st, 'enter a player name or id'); return; }
        if (p.id === null || p.id === undefined) { upStatus(st, 'id unknown for "' + p.name + '" — join a round first'); return; }
        var ok = kind === 'ban' ? proto.banPlayer(p.id) : proto.kickPlayer(p.id);
        upStatus(st, ok ? (kind === 'ban' ? 'banned ' : 'kicked ') + p.name : 'network engine not hooked yet');
      }
      wrap.querySelector('#st-ban-go').onclick = function () { doAction('ban'); };
      wrap.querySelector('#st-kick-go').onclick = function () { doAction('kick'); };
      // ---- host lobby controls (protocol packets; rounds bypass the 1-9 UI clamp) ----
      var lobbyState = { teamLock: false, teams: false };
      wrap.querySelector('#st-lobby-rounds-set').onclick = function () {
        if (!proto.isHost()) { upStatus(st, 'only the host can change rounds'); return; }
        var v = Number(wrap.querySelector('#st-lobby-rounds').value);
        if (!Number.isInteger(v) || v < 1 || v > 999) { upStatus(st, 'rounds must be a whole number 1-999'); return; }
        upStatus(st, proto.setRounds(v) ? 'rounds set to ' + v + ' (bypasses the lobby 1-9 clamp)' : 'rounds send failed');
      };
      wrap.querySelector('#st-lobby-teamlock').onclick = function (e) {
        if (!proto.isHost()) { upStatus(st, 'only the host can toggle team lock'); return; }
        lobbyState.teamLock = !lobbyState.teamLock;
        if (proto.setTeamLock(lobbyState.teamLock)) {
          e.currentTarget.textContent = 'Team lock: ' + (lobbyState.teamLock ? 'on' : 'off');
          upStatus(st, 'team lock ' + (lobbyState.teamLock ? 'on' : 'off'));
        } else upStatus(st, 'team lock send failed');
      };
      wrap.querySelector('#st-lobby-teams').onclick = function (e) {
        if (!proto.isHost()) { upStatus(st, 'only the host can toggle teams'); return; }
        lobbyState.teams = !lobbyState.teams;
        if (proto.setTeams(lobbyState.teams)) {
          e.currentTarget.textContent = 'Teams: ' + (lobbyState.teams ? 'on' : 'off');
          upStatus(st, 'teams ' + (lobbyState.teams ? 'on' : 'off'));
        } else upStatus(st, 'teams send failed');
      };
      wrap.querySelector('#st-lobby-rename').onclick = function () {
        if (!proto.isHost()) { upStatus(st, 'only the host can rename the room'); return; }
        var n = (wrap.querySelector('#st-lobby-name').value || '').trim().slice(0, 30);
        if (!n) { upStatus(st, 'enter a new room name'); return; }
        upStatus(st, proto.rename(n) ? 'room renamed to "' + n + '"' : 'rename send failed');
      };
      return true;
    } catch (_) { return false; }
  }
  if (!injectAutomation()) {
    var tries = 0;
    var iv = setInterval(function () {
      if (injectAutomation() || ++tries > 40) clearInterval(iv);
    }, 500);
  }

  /* auto-start loop: host + lobby + enabled button */
  setInterval(function () {
    if (!auto.start) return;
    try {
      if (!proto.isHost()) return;
      var btn = document.querySelector('#newbonklobby_startbutton');
      if (!btn) return;
      var lobby = document.getElementById('newbonklobby');
      if (lobby) {
        var cs = window.getComputedStyle(lobby);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return;
        if (lobby.offsetParent === null && lobby.style.display === 'none') return;
      }
      if (btn.disabled) return;
      var r = btn.getBoundingClientRect();
      if (!r.width && !r.height) return;
      btn.click();
      var st = document.getElementById('st-auto-status');
      upStatus(st, 'auto-start clicked ' + new Date().toLocaleTimeString());
    } catch (_) {}
  }, 3000);

  /* myId fallback: learn from the power hook when WS packets are unavailable */
  setInterval(function () {
    try {
      var mm = B.mod; if (!mm) return;
      if (mm.myId === null || mm.myId === undefined) {
        var PP = window.__bonkPower;
        var me = PP && typeof PP.getMe === 'function' ? PP.getMe() : null;
        if (me !== null && me !== undefined && Number(me) >= 0) { mm.myId = Number(me); }
      }
    } catch (_) {}
  }, 500);

  /* activity feed: protocol events worth watching */
  try {
    proto.on(10, function (payload, num, dir) {
      if (dir !== 'in') return;
      try {
        var feed = box && box.querySelector('#st-activity');
        if (!feed) return;
        var who = (payload && (payload.name || payload.sender)) || '?';
        var txt = (payload && (payload.message || payload.msg)) || '';
        if (!txt) return;
        var line = document.createElement('div');
        line.textContent = 'chat · ' + who + ': ' + String(txt).slice(0, 90);
        if (feed.textContent === 'No events yet') feed.textContent = '';
        feed.appendChild(line);
        while (feed.children.length > 40) feed.removeChild(feed.firstChild);
      } catch (_) {}
    });
  } catch (_) {}
})();
