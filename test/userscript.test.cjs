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
    cmd.run('/gravity -100');
    assert.equal(frame.__stGravityY, -20, 'reverse gravity stores a negative engine value');
    cmd.run('/nonexistent');
    assert.deepEqual(runtimeErrors, []);
  } finally {
    dom.window.close();
  }
});
