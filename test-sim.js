/* Comprehensive Local Windows Q800T Simulator for TV-Lock v1.3.11 (NOT packed into .wgt).
 * Tests every single requirement of the final TV-Lock specification end-to-end:
 * - Default: ALL apps & Live-TV start FREE (no PIN required)
 * - System apps (e-Manual, Privacy Settings, TVDeviceCare, PSBWebApp, org.tizen / com.samsung) filtered out
 * - Individual app locking + Live-TV locking + master "Gesamten TV sperren" switch
 * - PIN prompt on EVERY launch of a locked app + direct unlock (NO intermediate menu!)
 * - Leaving unlocked app revokes access (re-locks Live-TV if Live-TV locked, else re-watches apps)
 * - TizenTube 2-stage launch (0 fights on Stage 1, 1 lock on Stage 2) + slow-startup anti-loop
 * - Standby auto-lock, Parent Mode, Brute-force 30s lockout, Legacy PBKDF2 migration, LAN 403 security
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const assert = require('assert');

const SRC_DIR = __dirname;
let MOCK_8001_PORT = 0;
let SVC_PORT = 0;
const TEMP_STATE_DIR = path.join(os.tmpdir(), 'tvlock-sim-v1311-' + process.pid);
fs.mkdirSync(TEMP_STATE_DIR, { recursive: true });

// 01. Strict ES5 / Node v4.4.3 / Tizen sandbox require() allowlist + Chromium 69 CSS check
const ALLOWED_REQUIRES = new Set(['http', 'os', 'url', 'fs', 'path', 'crypto', 'tls', 'net']);
for (const rel of ['service/index.js', 'js/app.js']) {
    const full = path.join(SRC_DIR, rel);
    const src = fs.readFileSync(full, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
    assert(!/\b(let|const)\b/.test(src), 'Found let/const in ' + rel);
    assert(!/=>/.test(src), 'Found arrow function in ' + rel);
    assert(src.indexOf('`') === -1, 'Found template literal in ' + rel);
    assert(!/Buffer\.(from|alloc)/.test(src), 'Found Buffer.from/alloc in ' + rel);
    assert(!/['"]latin1['"]/.test(src), 'Found latin1 in ' + rel);
    let m;
    const reqRe = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    while ((m = reqRe.exec(src)) !== null) {
        assert(ALLOWED_REQUIRES.has(m[1]), 'Disallowed require("' + m[1] + '") in ' + rel);
    }
}
const cssSrc = fs.readFileSync(path.join(SRC_DIR, 'css/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
assert(!/\bgap\s*:/.test(cssSrc), 'css/style.css must NOT use Flexbox gap (ignored by Tizen 5.5 / Chromium 69)!');
console.log('[PASS] 01. Strict ES5 / Node v4.4.3 / Tizen sandbox require() allowlist + Chromium 69 CSS check');

let CATALOG = [
    { id: 'TVPinLock0.Lock', restId: 'TVPinLock0.Lock', name: 'TV-Lock', show: true, running: false, visible: false },
    { id: 'xvvl3S1TT1.TizenTubeStandalone', restId: 'xvvl3S1TT1.TizenTubeStandalone', name: 'TizenTube', show: true, running: false, visible: false, twoStage: true },
    { id: 'org.tizen.netflix-app', restId: '3201907018807', name: 'Netflix', show: true, running: true, visible: false },
    { id: 'MCmYXNxgcu.DisneyPlus', restId: '3201901017640', name: 'Disney+', show: true, running: false, visible: false },
    { id: '9Ur5IzDKqV.TizenYouTube', restId: '111299001912', name: 'YouTube', show: true, running: true, visible: false, nativeId: 'com.samsung.tv.cobalt-yt' },
    { id: 'My5jIduosH.smarttvftv', restId: '3202109024999', name: 'MagentaTV', show: true, running: false, visible: false, metaStoreId: '3202109024999' },
    { id: 'kIciSQlYEM.plex', restId: '3201512006963', name: 'Plex', show: true, running: false, visible: false },
    { id: 'org.volt.apps', restId: 'org.volt.apps', name: 'Apps', show: true, running: false, visible: false },
    { id: '9KN9k5Eqgh.Apps', restId: '9KN9k5Eqgh.Apps', name: 'Apps', show: true, running: false, visible: false },
    { id: 'A2STVStore.Store', restId: 'A2STVStore.Store', name: 'Apps2Samsung TV-Store', show: true, running: true, visible: false },
    // System / helper apps that MUST be filtered out!
    { id: 'Ja2mti1oVw.PSBWebApp', restId: 'Ja2mti1oVw.PSBWebApp', name: 'Apps', show: true, running: false, visible: false },
    { id: 'EJZZ9Mr6D2.emanual', restId: 'EJZZ9Mr6D2.emanual', name: 'e-Manual', show: true, running: false, visible: false },
    { id: 'w2VwCK465D.OTApp', restId: 'w2VwCK465D.OTApp', name: 'Samsung TV Plus Privacy Settings', show: true, running: false, visible: false },
    { id: 'qtMHjALHus.TVDeviceCare', restId: 'qtMHjALHus.TVDeviceCare', name: 'TVDeviceCare', show: true, running: false, visible: false },
    { id: 'zz99zz99zz.FuturePriv', restId: 'zz99zz99zz.FuturePriv', name: 'Privacy Choices', show: true, running: false, visible: false }
];
for (let k = 0; k < 60; k++) {
    CATALOG.push({ id: 'com.samsung.tv.sysdummy' + k, restId: '404', name: 'SysDummy' + k, show: true, running: false, visible: false });
}

const sim = {
    powerState: 'on',
    screenStateCb: null,
    lockLaunchCount: 0,
    osdCalls: [],
    edenResumeCalls: [],
    nativeLaunchCalls: [],
    tizenTubePendingTimer: null,
    byId(id) { return CATALOG.find(a => a.id === id || a.restId === id || a.nativeId === id) || null; },
    setForeground(id) {
        for (const a of CATALOG) a.visible = false;
        if (!id) return;
        const app = sim.byId(id);
        if (app) { app.running = true; app.visible = true; }
    },
    exitLockApp() {
        const lock = sim.byId('TVPinLock0.Lock');
        lock.running = false;
        lock.visible = false;
    },
    openTizenTubeCold(cancelBeforeStage2) {
        if (sim.tizenTubePendingTimer) clearTimeout(sim.tizenTubePendingTimer);
        const tt = sim.byId('xvvl3S1TT1.TizenTubeStandalone');
        sim.setForeground(tt.id);
        sim.tizenTubePendingTimer = setTimeout(() => {
            tt.running = false;
            tt.visible = false;
            if (cancelBeforeStage2) { sim.tizenTubePendingTimer = null; return; }
            sim.tizenTubePendingTimer = setTimeout(() => {
                sim.setForeground(tt.id);
                sim.tizenTubePendingTimer = null;
            }, 260);
        }, 180);
    },
    launchApp(id) {
        const app = sim.byId(id);
        if (!app) return false;
        if (app.id === 'TVPinLock0.Lock') { sim.lockLaunchCount++; sim.setForeground(app.id); return true; }
        if (app.twoStage && !app.running) { sim.openTizenTubeCold(false); return true; }
        sim.setForeground(app.id);
        return true;
    }
};

global.tizen = {
    power: {
        setScreenStateChangeListener: (cb) => { sim.screenStateCb = cb; }
    },
    ApplicationControl: function (op, u, m, c, d) { this.operation = op; this.data = d || []; },
    ApplicationControlData: function (k, v) { this.key = k; this.value = v; },
    application: {
        getAppsInfo: (ok) => setTimeout(() => ok(CATALOG.map(a => ({ id: a.id, name: a.name, show: a.show }))), 5),
        getAppMetaData: (id) => {
            const a = CATALOG.find(x => x.id === id);
            const md = [];
            if (a && a.metaStoreId) md.push({ key: 'http://samsung.com/tv/metadata/app.id', value: a.metaStoreId });
            if (a && a.nativeId) md.push({ key: 'http://samsung.com/tv/metadata/nativeID', value: a.nativeId });
            return md;
        },
        launch: (id, ok, err) => {
            // Simulate real Q800T behavior: launching 9Ur5IzDKqV.TizenYouTube directly fails; nativeID com.samsung.tv.cobalt-yt succeeds!
            if (id === '9Ur5IzDKqV.TizenYouTube') { if (err) setTimeout(() => err(new Error('UnknownError')), 5); return; }
            if (id === 'com.samsung.tv.cobalt-yt') sim.nativeLaunchCalls.push(id);
            if (sim.launchApp(id)) { if (ok) setTimeout(ok, 5); } else if (err) setTimeout(() => err(new Error('not found')), 5);
        },
        launchAppControl: (ctrl, id, ok, err) => {
            if (id === 'org.tizen.function-osd') { sim.osdCalls.push(ctrl.data); if (ok) setTimeout(ok, 5); return; }
            if (ctrl && ctrl.operation === 'http://samsung.com/appcontrol/operation/eden_resume') sim.edenResumeCalls.push(id);
            if (sim.launchApp(id)) { if (ok) setTimeout(ok, 5); } else if (err) setTimeout(() => err(new Error('err')), 5);
        }
    }
};

const mock8001 = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/v2/') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ device: { PowerState: sim.powerState } }));
    }
    const m = req.url.match(/^\/api\/v2\/applications\/([^/?]+)/);
    if (m) {
        const id = decodeURIComponent(m[1]);
        const app = CATALOG.find(a => a.restId === id);
        if (!app) { res.writeHead(404); return res.end('{"status":404}'); }
        if (req.method === 'POST') { sim.launchApp(app.id); res.writeHead(200); return res.end('{"ok":true}'); }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ id: app.restId, name: app.name, running: app.running, visible: app.visible }));
    }
    res.writeHead(404); res.end();
});

function reqSvc(host, method, p, body) {
    return new Promise((resolve, reject) => {
        const data = (body && method !== 'GET') ? JSON.stringify(body) : null;
        const r = http.request({
            host, port: SVC_PORT, path: p, method,
            headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}
        }, res => {
            let out = '';
            res.on('data', d => out += d);
            res.on('end', () => resolve({ code: res.statusCode, json: JSON.parse(out) }));
        });
        r.on('error', reject);
        if (data) r.write(data);
        r.end();
    });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeoutMs, label) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (await fn()) return;
        await sleep(50);
    }
    throw new Error('Timeout waiting for: ' + label);
}

(async () => {
    const net = require('net');
    // Pick guaranteed-free ephemeral ports so test-sim never collides with preview-pc.js or CI runners
    SVC_PORT = await new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.listen(0, '127.0.0.1', () => {
            const p = probe.address().port;
            probe.close(() => resolve(p));
        });
        probe.on('error', reject);
    });
    await new Promise(r => mock8001.listen(0, '127.0.0.1', r));
    MOCK_8001_PORT = mock8001.address().port;

    // Seed legacy v1.3.x state to verify PIN migration + clean all-FREE defaults
    const legacySalt = '00112233445566778899aabbccddeeff';
    let legacyHash = '1357';
    for (let i = 0; i < 5000; i++) legacyHash = crypto.createHmac('sha256', legacySalt).update(legacyHash).digest('hex');
    fs.writeFileSync(path.join(TEMP_STATE_DIR, 'tvlock-state.json'), JSON.stringify({
        salt: legacySalt, hash: legacyHash, lockOnWake: true, lockMode: 'smart-list', appRules: {}
    }));

    // Create simulated Samsung .webappservice.db with adjacent unrelated row + MagentaTV's real 13-digit Store ID!
    const MOCK_DBSPACE = path.join(TEMP_STATE_DIR, 'dbspace');
    fs.mkdirSync(MOCK_DBSPACE, { recursive: true });
    fs.writeFileSync(
        path.join(MOCK_DBSPACE, '.webappservice.db'),
        '3201901017640\x00MCmYXNxgcu.DisneyPlus\x00\x00My5jIduosH.smarttvftv\x003202109024999\x00MagentaTV'
    );

    process.env.TVLOCK_MOCK_8001_PORT = String(MOCK_8001_PORT);
    process.env.TVLOCK_PORT = String(SVC_PORT);
    process.env.TVLOCK_STATE_DIR = TEMP_STATE_DIR;
    process.env.TVLOCK_DBSPACE_DIR = MOCK_DBSPACE;
    process.env.TVLOCK_GUARD_TICK_MS = '100';
    process.env.TVLOCK_TWO_STAGE_MS = '650';
    process.env.TVLOCK_STARTUP_GRACE_MS = '3000';

    const tBoot = Date.now();
    const svc = require(path.join(SRC_DIR, 'service/index.js'));
    svc.onStart();
    await waitFor(async () => (await reqSvc('127.0.0.1', 'GET', '/apps')).json.apps.length >= 6, 2500, 'fast app discovery');
    assert(Date.now() - tBoot < 1500, 'App scan must be fast (<1.5s)');

    // Verify default language is English ('en') and switches cleanly to 'de' and back to 'en'
    const stInit = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
    assert.strictEqual(stInit.version, '1.5.0');
    assert.strictEqual(stInit.lang, 'en', 'Default language must be English (en)');

    // 02. System apps filtered & ALL apps + Live-TV + HDMI default to FREE!
    const appsRes = await reqSvc('127.0.0.1', 'GET', '/apps');
    const apps = appsRes.json.apps;
    assert.strictEqual(apps[0].id, '__LIVE_TV__', 'Live-TV must be first item in lockable list');
    assert.strictEqual(apps[1].id, '__HDMI__', 'HDMI Inputs must be second item in lockable list');
    assert(apps.every(a => a.locked === false), 'ALL apps and Live-TV MUST start FREE by default!');
    const ids = apps.map(a => a.id);
    for (const sysId of ['Ja2mti1oVw.PSBWebApp', 'org.volt.apps', 'EJZZ9Mr6D2.emanual', 'w2VwCK465D.OTApp', 'qtMHjALHus.TVDeviceCare', 'zz99zz99zz.FuturePriv']) {
        assert(!ids.includes(sysId), 'System app must be filtered out: ' + sysId);
    }
    const mg = apps.find(a => a.id === 'My5jIduosH.smarttvftv');
    assert(mg && mg.restId === '3202109024999', 'Dynamic 13-digit Store ID must be resolved via .AppBinaryManager.db + verified by name!');
    assert(ids.includes('9KN9k5Eqgh.Apps'), 'Real sideloaded Apps must not be shadowed by org.volt.apps!');
    // Opening Netflix while FREE must NOT lock!
    sim.setForeground('org.tizen.netflix-app');
    await sleep(300);
    assert.strictEqual((await reqSvc('127.0.0.1', 'GET', '/status')).json.locked, false, 'Unchecked app must open FREE');
    sim.setForeground(null);
    console.log('[PASS] 02. Default ALL FREE, system/privacy/e-Manual apps filtered & fast scan (' + (Date.now() - tBoot) + 'ms)');

    // 03. Legacy PIN auto-upgrade to PBKDF2 + PIN change
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/verify', { pin: '1357' })).json.ok, true);
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/setup', { currentPin: '1357', newPin: '2580' })).json.ok, true);
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/verify', { pin: '2580' })).json.ok, true);
    console.log('[PASS] 03. Legacy PIN PBKDF2 upgrade & PIN change');

    // 04. Lock ONLY Netflix -> Disney+ stays FREE, Netflix asks for PIN on EVERY launch!
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: 'org.tizen.netflix-app', locked: true })).json.locked, true);
    sim.setForeground('MCmYXNxgcu.DisneyPlus');
    await sleep(300);
    assert.strictEqual((await reqSvc('127.0.0.1', 'GET', '/status')).json.locked, false, 'Disney+ stays FREE');

    // Launch locked Netflix -> locks!
    sim.setForeground('org.tizen.netflix-app');
    await waitFor(async () => (await reqSvc('127.0.0.1', 'GET', '/status')).json.blockedApp?.id === 'org.tizen.netflix-app', 1500, 'Netflix lock #1');
    // Cancel works because Live-TV is FREE
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/cancel-app-lock', {})).json.ok, true);
    sim.exitLockApp(); sim.setForeground(null);

    // Open Netflix again -> enter PIN -> unlocks directly into Netflix -> leave -> open again -> locks AGAIN!
    sim.setForeground('org.tizen.netflix-app');
    await waitFor(async () => (await reqSvc('127.0.0.1', 'GET', '/status')).json.blockedApp?.id === 'org.tizen.netflix-app', 1500, 'Netflix lock #2');
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/allow-app', { pin: '2580', appId: 'org.tizen.netflix-app' })).json.ok, true);
    await waitFor(() => sim.byId('org.tizen.netflix-app').visible, 1500, 'Netflix restored to foreground');
    await sleep(250);
    // Exit Netflix -> back to watch -> re-open Netflix -> MUST ask for PIN again!
    sim.setForeground(null);
    await waitFor(async () => (await reqSvc('127.0.0.1', 'GET', '/status')).json.sessionMode === 'watch', 1500, 'Netflix exited -> watch');
    sim.setForeground('org.tizen.netflix-app');
    await waitFor(async () => (await reqSvc('127.0.0.1', 'GET', '/status')).json.blockedApp?.id === 'org.tizen.netflix-app', 1500, 'Netflix re-locks on 2nd open!');
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/cancel-app-lock', {})).json.ok, true);
    sim.exitLockApp(); sim.setForeground(null);
    console.log('[PASS] 04. Individual app lock: Disney+ FREE, Netflix asks PIN every launch & Return cancels safely');

    // 05. TizenTube locked: 2-stage cold start (0 fights on Stage 1, 1 lock on Stage 2) + smooth unlock!
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: 'xvvl3S1TT1.TizenTubeStandalone', locked: true });
    const cBefore = sim.lockLaunchCount;
    sim.byId('xvvl3S1TT1.TizenTubeStandalone').running = false;
    sim.openTizenTubeCold(false);
    await sleep(220);
    assert.strictEqual(sim.lockLaunchCount, cBefore, 'Must NOT fight TizenTube Stage 1');
    await waitFor(async () => (await reqSvc('127.0.0.1', 'GET', '/status')).json.blockedApp?.id === 'xvvl3S1TT1.TizenTubeStandalone' && sim.byId('TVPinLock0.Lock').visible, 2000, 'TizenTube Stage 2 lock');
    assert.strictEqual(sim.lockLaunchCount, cBefore + 1, 'Locks ONCE on Stage 2');
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/allow-app', { pin: '2580', appId: 'xvvl3S1TT1.TizenTubeStandalone' })).json.ok, true);
    await waitFor(() => sim.byId('xvvl3S1TT1.TizenTubeStandalone').visible, 1500, 'TizenTube visible after unlock');
    sim.byId('xvvl3S1TT1.TizenTubeStandalone').visible = false; await sleep(300); sim.byId('xvvl3S1TT1.TizenTubeStandalone').visible = true;
    assert.strictEqual((await reqSvc('127.0.0.1', 'GET', '/status')).json.sessionMode, 'single-app');
    console.log('[PASS] 05. TizenTube 2-stage launch (0 fights) + unlock survives Stage 1->2 gap');

    // 06. Master switch "Gesamten TV sperren" (lockAllTv=true): Standby locks Live-TV + ALL apps!
    await reqSvc('127.0.0.1', 'POST', '/settings', { pin: '2580', lockAllTv: true, lockOnWake: true });
    // Standby -> Wake -> Live-TV MUST immediately be locked!
    sim.powerState = 'standby'; await sleep(260); sim.powerState = 'on';
    await waitFor(async () => (await reqSvc('127.0.0.1', 'GET', '/status')).json.locked && sim.byId('TVPinLock0.Lock').visible, 1500, 'Full TV wake lock');
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/cancel-app-lock', {})).code, 403, 'Cannot cancel full-TV/Live-TV lock');
    // Enter PIN -> unlocks Live-TV, while even previously-free Disney+ is NOW locked!
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/unlock-livetv', { pin: '2580' })).json.ok, true);
    sim.exitLockApp(); sim.setForeground(null);
    sim.setForeground('MCmYXNxgcu.DisneyPlus');
    await waitFor(async () => (await reqSvc('127.0.0.1', 'GET', '/status')).json.blockedApp?.id === 'MCmYXNxgcu.DisneyPlus', 1500, 'Disney+ locked under lockAllTv');
    // Unlock ONLY Disney+ -> when child leaves Disney+ back to Live-TV, Live-TV MUST IMMEDIATELY re-lock!
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/allow-app', { pin: '2580', appId: 'MCmYXNxgcu.DisneyPlus' })).json.ok, true);
    await waitFor(() => sim.byId('MCmYXNxgcu.DisneyPlus').visible, 1500, 'Disney+ restored');
    await sleep(250);
    sim.setForeground(null); // child exits Disney+ to Live-TV
    await waitFor(async () => {
        const st = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
        return st.locked && st.blockedApp === null && sim.byId('TVPinLock0.Lock').visible;
    }, 1800, 'Leaving unlocked app re-locks Live-TV under lockAllTv!');
    console.log('[PASS] 06. Master "Gesamten TV sperren": locks Live-TV on Standby, locks all apps & re-locks Live-TV on app exit');

    // 06b. Live-TV LOCKED + Disney+ LOCKED + Plex LOCKED + Apps(9KN9k5Eqgh.Apps) FREE:
    //      - Switching Disney+ -> FREE Apps MUST NOT falsely lock Apps as Live-TV!
    //      - Switching FREE Apps -> Live-TV MUST lock Live-TV!
    //      - Switching from unlocked Live-TV -> locked MagentaTV / Plex MUST lock MagentaTV / Plex!
    await reqSvc('127.0.0.1', 'POST', '/settings', { pin: '2580', lockAllTv: false });
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: '__LIVE_TV__', locked: true });
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: 'MCmYXNxgcu.DisneyPlus', locked: true });
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: 'kIciSQlYEM.plex', locked: true });
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: 'My5jIduosH.smarttvftv', locked: true });
    // Unlock Disney+ (single-app, liveTvUnlocked=false)
    await reqSvc('127.0.0.1', 'POST', '/allow-app', { pin: '2580', appId: 'MCmYXNxgcu.DisneyPlus' });
    await waitFor(() => sim.byId('MCmYXNxgcu.DisneyPlus').visible, 1500, 'Disney+ visible');
    await sleep(250);
    // Switch directly from Disney+ -> FREE Apps (9KN9k5Eqgh.Apps): MUST NOT lock!
    sim.setForeground('9KN9k5Eqgh.Apps');
    await sleep(600);
    assert.strictEqual((await reqSvc('127.0.0.1', 'GET', '/status')).json.locked, false, 'FREE app 9KN9k5Eqgh.Apps must NOT be locked as Live-TV!');
    // Switch from FREE Apps -> locked Live-TV: MUST lock Live-TV!
    sim.setForeground(null);
    await waitFor(async () => {
        const st = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
        return st.locked && st.blockedApp === null;
    }, 1500, 'Exiting FREE app to locked Live-TV must lock Live-TV');
    // Unlock Live-TV -> open locked MagentaTV -> MUST lock MagentaTV (NOT Live-TV)!
    await reqSvc('127.0.0.1', 'POST', '/unlock-livetv', { pin: '2580' });
    sim.exitLockApp(); sim.setForeground('My5jIduosH.smarttvftv');
    await waitFor(async () => (await reqSvc('127.0.0.1', 'GET', '/status')).json.blockedApp?.id === 'My5jIduosH.smarttvftv', 1500, 'MagentaTV lock from Live-TV');
    // Unlock MagentaTV -> switch directly to locked Plex -> MUST lock Plex (NOT Live-TV)!
    await reqSvc('127.0.0.1', 'POST', '/allow-app', { pin: '2580', appId: 'My5jIduosH.smarttvftv' });
    await waitFor(() => sim.byId('My5jIduosH.smarttvftv').visible, 1500, 'MagentaTV visible');
    await sleep(250);
    sim.setForeground('kIciSQlYEM.plex');
    await waitFor(async () => (await reqSvc('127.0.0.1', 'GET', '/status')).json.blockedApp?.id === 'kIciSQlYEM.plex', 1500, 'Direct switch MagentaTV -> Plex must lock Plex (not Live-TV!)');
    // Restore lockAllTv=true for check 07/08
    await reqSvc('127.0.0.1', 'POST', '/settings', { pin: '2580', lockAllTv: true });
    console.log('[PASS] 06b. FREE app never misidentified as Live-TV; MagentaTV & Plex lock cleanly from Live-TV or app switch');

    // 07. Parent Mode pauses all locks; instant 1s Standby via tizen.power SCREEN_OFF -> SCREEN_NORMAL immediately re-locks Live-TV!
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/parent-mode', { pin: '2580', enable: true })).json.sessionMode, 'parent-free');
    sim.exitLockApp();
    sim.setForeground('org.tizen.netflix-app');
    await sleep(300);
    assert.strictEqual((await reqSvc('127.0.0.1', 'GET', '/status')).json.locked, false, 'Parent Mode allows all apps');
    assert(typeof sim.screenStateCb === 'function', 'tizen.power screen listener must be attached');
    // Simulate a quick 1-second Standby -> Wake via native tizen.power event!
    sim.screenStateCb('SCREEN_NORMAL', 'SCREEN_OFF');
    await sleep(150);
    sim.screenStateCb('SCREEN_OFF', 'SCREEN_NORMAL');
    await waitFor(async () => (await reqSvc('127.0.0.1', 'GET', '/status')).json.locked && sim.byId('TVPinLock0.Lock').visible, 1500, 'Instant wake lock via tizen.power');
    console.log('[PASS] 07. Parent Mode pauses locks; instant 1s Standby/Wake via tizen.power locks Live-TV immediately');

    // 08. Unchecking 1 app while lockAllTv=true converts to explicit rules; turning lockAllTv OFF clears ALL locks!
    const tgl = await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: 'MCmYXNxgcu.DisneyPlus', locked: false });
    assert.strictEqual(tgl.json.ok, true);
    assert.strictEqual(tgl.json.lockAllTv, false);
    assert.strictEqual(tgl.json.lockLiveTv, true);
    assert.strictEqual(tgl.json.locked, false);
    // Re-enable lockAllTv ON, then turn lockAllTv OFF -> must also clear previously manually locked Netflix/TizenTube/Live-TV!
    await reqSvc('127.0.0.1', 'POST', '/settings', { pin: '2580', lockAllTv: true });
    const offAll = await reqSvc('127.0.0.1', 'POST', '/settings', { pin: '2580', lockAllTv: false });
    assert.strictEqual(offAll.json.lockAllTv, false);
    assert.strictEqual(offAll.json.lockLiveTv, false);
    assert.strictEqual(offAll.json.lockedAppCount, 0);
    const appsAllFree = (await reqSvc('127.0.0.1', 'GET', '/apps')).json.apps;
    assert(appsAllFree.every(a => a.locked === false), 'Turning lockAllTv OFF must unlock all previously locked apps too!');
    console.log('[PASS] 08. Unchecking 1 app converts rules; turning Alle Apps sperren OFF clears ALL locks cleanly');

    // 08b. Verify v1.4.1 hardware fixes: YouTube unlocks via dynamic nativeID (com.samsung.tv.cobalt-yt) & Plex resumes via eden_resume!
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: '9Ur5IzDKqV.TizenYouTube', locked: true });
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: 'kIciSQlYEM.plex', locked: true });
    sim.nativeLaunchCalls = [];
    sim.edenResumeCalls = [];
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/allow-app', { pin: '2580', appId: '9Ur5IzDKqV.TizenYouTube' })).json.ok, true);
    await waitFor(() => sim.byId('9Ur5IzDKqV.TizenYouTube').visible, 1500, 'YouTube restored via nativeID');
    assert(sim.nativeLaunchCalls.includes('com.samsung.tv.cobalt-yt'), 'YouTube MUST launch via metadata nativeID com.samsung.tv.cobalt-yt');
    sim.setForeground(null);
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/allow-app', { pin: '2580', appId: 'kIciSQlYEM.plex' })).json.ok, true);
    await waitFor(() => sim.byId('kIciSQlYEM.plex').visible, 1500, 'Plex restored via eden_resume');
    assert(sim.edenResumeCalls.includes('kIciSQlYEM.plex'), 'Plex MUST try eden_resume first');
    await reqSvc('127.0.0.1', 'POST', '/settings', { pin: '2580', lockAllTv: false });
    sim.setForeground(null);
    console.log('[PASS] 08b. v1.4.1 hardware fixes: YouTube nativeID (cobalt-yt) + eden_resume app restore verified');

    // 08c. v1.5.0: Separate Live TV vs HDMI locking + Samsung Apps Store (signal: null) NEVER misidentified as Live TV!
    await reqSvc('127.0.0.1', 'POST', '/settings', { pin: '2580', lockAllTv: false });
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: '__LIVE_TV__', locked: true });
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: '__HDMI__', locked: false });
    // Put Guard into a locked Live TV state, then simulate Samsung Apps Store (org.volt.apps) -> signal=null!
    await reqSvc('127.0.0.1', 'POST', '/allow-app', { pin: '2580', appId: 'kIciSQlYEM.plex' });
    await waitFor(() => sim.byId('kIciSQlYEM.plex').visible, 1500, 'Plex visible');
    await sleep(150);
    // User exits Plex into Samsung Apps Store: briefly no fresh signal, then signal:null arrives -> MUST NOT lock as Live TV!
    sim.setForeground(null);
    await sleep(150);
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'TV', number: 1, signal: null });
    await sleep(500);
    assert.strictEqual((await reqSvc('127.0.0.1', 'GET', '/status')).json.locked, false, 'Samsung Apps Store (signal:null) must NOT be locked as Live TV!');
    // User switches to FREE HDMI 3 (signal: true) -> MUST stay FREE while Live TV is LOCKED!
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'HDMI', number: 3, signal: true });
    await sleep(500);
    assert.strictEqual((await reqSvc('127.0.0.1', 'GET', '/status')).json.locked, false, 'HDMI 3 must stay FREE when only Live TV is locked!');
    // User switches to LOCKED Live TV (TV 1, signal: true) -> MUST lock as blockedSource="tv"!
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'TV', number: 1, signal: true });
    await waitFor(async () => {
        const st = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
        return st.locked && st.blockedSource === 'tv';
    }, 1500, 'Switching from HDMI to locked Live TV must lock TV');
    // Now reverse: unlock Live TV, lock ONLY HDMI, switch to HDMI 3 -> MUST lock as blockedSource="hdmi"!
    await reqSvc('127.0.0.1', 'POST', '/unlock-livetv', { pin: '2580' });
    sim.exitLockApp();
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: '__LIVE_TV__', locked: false });
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: '__HDMI__', locked: true });
    // Enter single-app & exit to reset hdmiUnlocked, then land on HDMI 3!
    await reqSvc('127.0.0.1', 'POST', '/allow-app', { pin: '2580', appId: 'kIciSQlYEM.plex' });
    await waitFor(() => sim.byId('kIciSQlYEM.plex').visible, 1500, 'Plex visible 2');
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'HDMI', number: 3, signal: true });
    sim.setForeground(null);
    await waitFor(async () => {
        const st = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
        return st.locked && st.blockedSource === 'hdmi';
    }, 1500, 'HDMI 3 must lock with blockedSource="hdmi" when HDMI is locked');
    await reqSvc('127.0.0.1', 'POST', '/unlock-livetv', { pin: '2580' });
    sim.exitLockApp();
    // Test Standby/Wake when ONLY Live TV is locked (HDMI/AVR like MRX 740 is FREE!):
    // Waking on HDMI 3 MUST NOT falsely lock as Live TV!
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: '__LIVE_TV__', locked: true });
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: '__HDMI__', locked: false });
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'HDMI', number: 3, signal: true });
    sim.screenStateCb('SCREEN_NORMAL', 'SCREEN_OFF');
    await sleep(150);
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'HDMI', number: 3, signal: true });
    sim.screenStateCb('SCREEN_OFF', 'SCREEN_NORMAL');
    await sleep(450);
    assert.strictEqual((await reqSvc('127.0.0.1', 'GET', '/status')).json.locked, false, 'Waking on FREE HDMI 3 must NOT falsely lock Live TV!');
    await reqSvc('127.0.0.1', 'POST', '/settings', { pin: '2580', lockAllTv: false });
    console.log('[PASS] 08c. v1.5.0: Separate Live TV vs HDMI locking + Standby/Wake on HDMI + Samsung Apps (signal:null) verified!');

    // 08d. Regression suite: Both Live TV + HDMI locked -> enabling HDMI in Settings, bidirectional TV<->HDMI switch,
    //      FREE app exit re-arming, Standby/Wake on HDMI (zero double-lock!), and Live-TV-only return from FREE HDMI!
    await reqSvc('127.0.0.1', 'POST', '/settings', { pin: '2580', lockAllTv: false });
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'TV', number: 1, signal: true });
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: '__LIVE_TV__', locked: true, sourceType: 'TV' });
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: '__HDMI__', locked: true, sourceType: 'TV' });
    sim.setForeground(null);
    // Staying on TV 1 right after closing Settings stays unlocked, then switching to HDMI 3 MUST lock immediately!
    await sleep(300);
    assert.strictEqual((await reqSvc('127.0.0.1', 'GET', '/status')).json.locked, false, 'TV 1 stays unlocked right after closing Settings');
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'HDMI', number: 3, signal: true });
    await waitFor(async () => {
        const st = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
        return st.locked && st.blockedSource === 'hdmi';
    }, 1500, 'Switching TV 1 -> HDMI 3 right after enabling HDMI lock must lock HDMI!');
    // Unlock HDMI 3 -> switch back to TV 1 -> TV 1 MUST lock!
    await reqSvc('127.0.0.1', 'POST', '/unlock-livetv', { pin: '2580' });
    sim.exitLockApp();
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'HDMI', number: 3, signal: true });
    await sleep(300);
    assert.strictEqual((await reqSvc('127.0.0.1', 'GET', '/status')).json.locked, false, 'Unlocked HDMI 3 stays unlocked');
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'TV', number: 1, signal: true });
    await waitFor(async () => {
        const st = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
        return st.locked && st.blockedSource === 'tv';
    }, 1500, 'Switching HDMI 3 -> TV 1 must lock Live TV!');
    // Unlock TV 1 -> open FREE A2STVStore.Store -> close back to TV 1 -> TV 1 MUST re-lock!
    await reqSvc('127.0.0.1', 'POST', '/unlock-livetv', { pin: '2580' });
    sim.exitLockApp();
    sim.setForeground('A2STVStore.Store');
    await sleep(250);
    assert.strictEqual((await reqSvc('127.0.0.1', 'GET', '/status')).json.locked, false, 'FREE app A2STVStore.Store stays free');
    sim.setForeground(null);
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'TV', number: 1, signal: true });
    await waitFor(async () => {
        const st = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
        return st.locked && st.blockedSource === 'tv';
    }, 1500, 'Exiting FREE app back to locked Live TV must re-lock Live TV!');
    // Standby/Wake with BOTH locked while TV wakes on HDMI 3 -> locks with blockedSource="any", PIN unlocks cleanly with ZERO double-lock,
    // and then switching HDMI 3 -> TV 1 locks Live TV!
    sim.screenStateCb('SCREEN_NORMAL', 'SCREEN_OFF');
    await sleep(120);
    sim.screenStateCb('SCREEN_OFF', 'SCREEN_NORMAL');
    await waitFor(async () => {
        const st = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
        return st.locked && st.blockedSource === 'any';
    }, 1500, 'Wake with both TV & HDMI locked locks as blockedSource="any"');
    await reqSvc('127.0.0.1', 'POST', '/unlock-livetv', { pin: '2580' });
    sim.exitLockApp();
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'HDMI', number: 3, signal: true });
    await sleep(450);
    const stAfterWakeHdmi = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
    assert.strictEqual(stAfterWakeHdmi.locked, false, 'Unlocking wake lock onto HDMI 3 must NOT double-lock!');
    assert.strictEqual(stAfterWakeHdmi.unlockedInput, 'hdmi', 'Pending wake unlock must bind to hdmi');
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'TV', number: 1, signal: true });
    await waitFor(async () => {
        const st = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
        return st.locked && st.blockedSource === 'tv';
    }, 1500, 'Switching from wake-unlocked HDMI 3 to TV 1 must lock Live TV!');
    // Only Live TV locked, HDMI FREE: unlock Live TV -> switch to FREE HDMI 3 -> switch back to Live TV -> Live TV MUST lock again!
    await reqSvc('127.0.0.1', 'POST', '/unlock-livetv', { pin: '2580' });
    sim.exitLockApp();
    await reqSvc('127.0.0.1', 'POST', '/app-rule', { pin: '2580', appId: '__HDMI__', locked: false, sourceType: 'TV' });
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'HDMI', number: 3, signal: true });
    await sleep(400);
    const stFreeHdmi = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
    assert.strictEqual(stFreeHdmi.locked, false, 'Free HDMI 3 stays free');
    assert.strictEqual(stFreeHdmi.unlockedInput, null, 'Switching to free HDMI 3 revokes previous Live TV unlock');
    await reqSvc('127.0.0.1', 'POST', '/source', { type: 'TV', number: 1, signal: true });
    await waitFor(async () => {
        const st = (await reqSvc('127.0.0.1', 'GET', '/status')).json;
        return st.locked && st.blockedSource === 'tv';
    }, 1500, 'Returning from free HDMI 3 to locked Live TV must re-lock Live TV!');
    await reqSvc('127.0.0.1', 'POST', '/settings', { pin: '2580', lockAllTv: false });
    console.log('[PASS] 08d. Both Live TV + HDMI locked: Settings toggle, bidirectional TV<->HDMI, FREE-app exit & zero wake double-lock verified!');

    // 09. Language switch (en <-> de), Native 123 OSD, Brute-Force 30s lockout, /diag REMOVED & Port 8145 CLOSED on LAN!
    const toDe = await reqSvc('127.0.0.1', 'POST', '/settings', { pin: '2580', lang: 'de' });
    assert.strictEqual(toDe.json.ok, true);
    assert.strictEqual(toDe.json.lang, 'de');
    const appsDe = (await reqSvc('127.0.0.1', 'GET', '/apps')).json.apps;
    assert.strictEqual(appsDe[0].name, 'Live-TV');
    assert.strictEqual(appsDe[1].name, 'HDMI-Eingänge');
    const toEn = await reqSvc('127.0.0.1', 'POST', '/settings', { pin: '2580', lang: 'en' });
    assert.strictEqual(toEn.json.lang, 'en');
    const appsEn = (await reqSvc('127.0.0.1', 'GET', '/apps')).json.apps;
    assert.strictEqual(appsEn[0].name, 'Live TV');
    assert.strictEqual(appsEn[1].name, 'HDMI Inputs');

    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/open123', {})).json.ok, true);
    assert.strictEqual(sim.osdCalls.length, 1);

    // /diag MUST be completely removed (404 even on loopback!)
    assert.strictEqual((await reqSvc('127.0.0.1', 'GET', '/diag')).code, 404, '/diag must be removed in v1.4.0!');

    for (let t = 1; t <= 4; t++) assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/verify', { pin: '0000' })).json.waitLeftMs, 0);
    assert((await reqSvc('127.0.0.1', 'POST', '/verify', { pin: '0000' })).json.waitLeftMs > 25000);
    assert.strictEqual((await reqSvc('127.0.0.1', 'POST', '/verify', { pin: '2580' })).code, 429);

    // Verify port is strictly bound to 127.0.0.1 (LAN IP must REFUSE TCP connection!)
    let lanIp = null;
    const ifs = os.networkInterfaces();
    for (const k in ifs) {
        for (const a of ifs[k]) { if (a.family === 'IPv4' && !a.internal) { lanIp = a.address; break; } }
        if (lanIp) break;
    }
    if (lanIp) {
        const lanClosed = await new Promise((resolve) => {
            const s = net.connect({ host: lanIp, port: SVC_PORT, timeout: 1000 }, () => { s.destroy(); resolve(false); });
            s.on('error', () => resolve(true));
            s.on('timeout', () => { s.destroy(); resolve(true); });
        });
        assert.strictEqual(lanClosed, true, 'Port MUST be completely closed on LAN IP ' + lanIp);
    }
    console.log('[PASS] 09. Language switch (en<->de), 123 OSD, 30s lockout, /diag REMOVED (404) & port CLOSED on LAN (127.0.0.1 only!)');

    svc.onStop();
    mock8001.close();
    fs.rmSync(TEMP_STATE_DIR, { recursive: true, force: true });
    console.log('\n=== ALL 9 UNIFIED SPEC SIMULATIONS PASSED! ===');
    process.exit(0);
})().catch(err => {
    console.error('\nSIMULATION FAILED:', err);
    try { mock8001.close(); } catch (e) {}
    try { fs.rmSync(TEMP_STATE_DIR, { recursive: true, force: true }); } catch (e) {}
    process.exit(1);
});
