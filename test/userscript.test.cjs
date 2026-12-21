const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const script = path.join(__dirname, '..', 'bonk-menu.user.js');
const source = fs.readFileSync(script, 'utf8');

test('userscript parses as JavaScript', () => {
  const result = spawnSync(process.execPath, ['--check', script], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('top-frame menu guard exits without installing the menu singleton', () => {
  const win = {};
  win.top = win;
  win.self = win;
  const context = {
    window: win,
    console,
    Node: function Node() {},
    WebSocket: function WebSocket() {},
    XMLHttpRequest: function XMLHttpRequest() {},
    fetch: () => Promise.reject(new Error('network disabled in test')),
    setInterval: () => 1,
    clearInterval: () => {},
  };
  context.Node.prototype.appendChild = function appendChild() {};
  context.Node.prototype.insertBefore = function insertBefore() {};
  context.WebSocket.prototype.send = function send() {};
  vm.runInNewContext(source, context, { filename: 'bonk-menu.user.js', timeout: 1000 });
  assert.equal(win.__soloTeleport, undefined);
});

test('iframe runtime mounts the menu and guards host moderation calls', async () => {
  const runtimeErrors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => runtimeErrors.push(error.message));
  virtualConsole.on('error', error => runtimeErrors.push(String(error)));
  const dom = new JSDOM('<!doctype html><iframe></iframe>', {
    url: 'https://bonk.io/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
  });
  const frame = dom.window.document.querySelector('iframe').contentWindow;
  try {
    frame.eval(source);
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.ok(frame.document.querySelector('#st-panel'), 'menu panel should mount in the game iframe');
    assert.equal(frame.document.querySelectorAll('#st-panel [role="tab"]').length, 8);
    const teleportPage = frame.document.querySelector('#st-panel [data-page="teleport"]');
    assert.equal(frame.getComputedStyle(teleportPage).backgroundColor, 'rgba(0, 0, 0, 0)');
    assert.ok(frame.getComputedStyle(frame.document.querySelector('#st-panel .ui-card')).backgroundColor.includes('0.34'));
    const proto = frame.__bonkProto;
    assert.ok(proto, 'protocol helper should initialize');
    const botMath = frame.__stBridgeEx.projectileClosestApproach;
    assert.equal(typeof botMath, 'function', 'bot projectile predictor should initialize');
    const directHit = botMath(100, 0, -1000, 0);
    assert.ok(Math.abs(directHit.time - 0.1) < 1e-9, 'projectile time-to-impact should use velocity-squared units');
    assert.equal(directHit.distance, 0, 'direct approach should predict a zero miss distance');
    const nearMiss = botMath(100, 40, -1000, 0);
    assert.equal(nearMiss.distance, 40, 'projectile predictor should calculate perpendicular miss distance');
    assert.equal(botMath(100, 0, 1000, 0), null, 'projectiles moving away should not be reported as threats');
    assert.equal(botMath(100, 0, 0, 0), null, 'stationary objects should not have an impact prediction');
    const calls = [];
    frame.__bonkPower = { net: { banPlayer: id => calls.push(['ban', id]) } };
    frame.__stBridge.mod.myId = 1;
    frame.__stBridge.mod.hostId = 2;
    assert.equal(proto.banPlayer(4), false, 'non-host must not moderate');
    assert.equal(proto.kickPlayer(4), false, 'non-host must not moderate');
    assert.deepEqual(calls, []);
    frame.__stBridge.mod.myId = 2;
    frame.__stBridge.mod.hostId = 2;
    assert.equal(proto.banPlayer(4), true, 'host may ban a valid other player');
    assert.equal(proto.banPlayer(2), false, 'host cannot target self');
    assert.equal(proto.banPlayer(NaN), false, 'invalid player ID must be rejected');
    assert.equal(proto.kickPlayer(4), false, 'kick must not silently fall back to ban');
    assert.deepEqual(calls, [['ban', 4]]);
    // v3.4 feature pack: controls mount and chat commands respond safely.
    for (const id of ['st-phys-freeze', 'st-phys-burst', 'st-phys-catapult', 'st-phys-scatter',
      'st-gravity', 'st-gravity-set', 'st-aimlearn', 'st-wheel', 'st-wheelbar',
      'st-namerainbow', 'st-namecolor', 'st-namecolor-set', 'st-namecolor-reset']) {
      assert.ok(frame.document.querySelector('#st-panel #' + id), id + ' should mount');
    }
    const cmd = frame.__stMenuCmd;
    assert.ok(cmd && typeof cmd.run === 'function', 'menu chat command handler should exist');
    cmd.run('/learn');
    cmd.run('/color 255 0 0');
    assert.equal(frame.__stGravityY, undefined, 'gravity hook stays untouched until applied');
    frame.document.querySelector('#st-panel #st-gravity-set').click();
    assert.equal(frame.__stGravityY, 20, 'applying normal gravity stores the engine default');
    // Settings import must preserve all supported heavy modes, including contact tap.
    frame.prompt = () => JSON.stringify({ heavyMode: 'tap' });
    frame.document.querySelector('#st-panel #st-import').click();
    assert.equal(frame.document.querySelector('#st-panel #st-heavy-mode').value, 'tap',
      'settings import should preserve the supported tap heavy mode');
    frame.prompt = () => JSON.stringify({ heavyMode: 'unsupported' });
    frame.document.querySelector('#st-panel #st-import').click();
    assert.equal(frame.document.querySelector('#st-panel #st-heavy-mode').value, 'tap',
      'unsupported heavy modes should not replace the current mode');
    cmd.run('/gravity -100');
    assert.equal(frame.__stGravityY, -20, 'reverse gravity stores a negative engine value');
    cmd.run('/nonexistent');
    // v3.5 feature pack: AI assistant, translator, typing display, auto rejoin,
    // account switcher and music player mount and respond safely.
    for (const id of ['st-chatgpt', 'st-chatgpt-key', 'st-chatgpt-model', 'st-chatgpt-endpoint',
      'st-chatgpt-trigger', 'st-translate', 'st-translate-lang', 'st-translate-status',
      'st-typing-display', 'st-autorejoin', 'st-acc-capture', 'st-acc-pass', 'st-acc-unlock',
      'st-acc-export', 'st-acc-import', 'st-acc-list', 'st-music-url', 'st-music-play',
      'st-music-stop', 'st-music-vol']) {
      assert.ok(frame.document.querySelector('#st-panel #' + id), id + ' should mount');
    }
    // the command intercept must swallow ALL menu commands locally (v3.5 fix)
    assert.ok(/tp\|zoom\|off\|rainbow\|color\|gravity\|freeze\|burst\|wheel\|learn\|ai\|key\|aimodel/.test(source),
      'chat command intercept should match every menu command');
    // AI pre-chat hook: inert while off, consumes trigger messages while on
    assert.equal(typeof frame.__stPreChat, 'function', 'AI pre-chat hook should install');
    assert.equal(frame.__stPreChat('hello gpt there'), false, 'trigger ignored while AI is off');
    frame.document.querySelector('#st-panel #st-chatgpt').click();
    assert.equal(frame.__stPreChat('hello gpt there'), true, 'trigger consumed while AI is on');
    assert.equal(frame.__stPreChat('plain chat'), false, 'ordinary chat passes through');
    frame.document.querySelector('#st-panel #st-chatgpt').click();
    cmd.run('/ai');
    cmd.run('/key test-key');
    cmd.run('/aimodel gpt-4o-mini');
    // translator toggle updates its status line
    frame.document.querySelector('#st-panel #st-translate').click();
    assert.ok(frame.document.querySelector('#st-panel #st-translate-status').textContent.includes('on'),
      'translator status should reflect the toggle');
    frame.document.querySelector('#st-panel #st-translate').click();
    // account vault starts locked and refuses an empty passphrase
    assert.ok(frame.document.querySelector('#st-panel #st-acc-list').textContent.includes('locked'),
      'account vault should start locked');
    frame.document.querySelector('#st-panel #st-acc-unlock').click();
    assert.ok(frame.document.querySelector('#st-panel #st-acc-status').textContent.includes('passphrase'),
      'empty passphrase should be refused with guidance');
    const vaultFile = frame.document.querySelector('#st-panel #st-acc-import-file');
    const importVault = async content => {
      Object.defineProperty(vaultFile, 'files', { configurable: true, value: [new frame.File([content], 'vault.json')] });
      vaultFile.dispatchEvent(new frame.Event('change', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 20));
    };
    await importVault(JSON.stringify({ v: 1, salt: 'bad', iv: 'bad', data: 'bad' }));
    assert.ok(frame.document.querySelector('#st-panel #st-acc-status').textContent.includes('Import failed'),
      'malformed vault files should be rejected');
    assert.equal(frame.localStorage.getItem('stAcctVault'), null,
      'malformed vault files must not overwrite the stored vault');
    await importVault('x'.repeat(1024 * 1024 + 1));
    assert.ok(frame.document.querySelector('#st-panel #st-acc-status').textContent.includes('too large'),
      'oversized vault files should be rejected before reading');
    // custom game modes respond to buttons and chat commands
    for (const id of ['st-mode-classic', 'st-mode-zerog', 'st-mode-moon', 'st-mode-heavy',
      'st-mode-chaos', 'st-mode-boost', 'st-mode-status', 'st-xp-farm', 'st-xp-interval', 'st-xp-count']) {
      assert.ok(frame.document.querySelector('#st-panel #' + id), id + ' should mount');
    }
    frame.document.querySelector('#st-panel #st-mode-moon').click();
    assert.ok(frame.document.querySelector('#st-panel #st-mode-status').textContent.includes('moon hop'),
      'mode buttons should update the mode status');
    cmd.run('/mode chaos');
    assert.ok(frame.document.querySelector('#st-panel #st-mode-status').textContent.includes('chaos'),
      '/mode chaos should engage chaos mode');
    cmd.run('/mode bogus');
    cmd.run('/xp on');
    cmd.run('/xp off');
    cmd.run('/mode classic');
    assert.deepEqual(runtimeErrors, []);
  } finally {
    dom.window.close();
  }
});
