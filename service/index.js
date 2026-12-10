/* TV-Lock background guard service v1.5.0 (ES5 compatible with Samsung Tizen Node v4.4.3).
 *
 * Production Hardened Release:
 * - Strictly bound to 127.0.0.1:8145 (zero LAN/Wi-Fi ports exposed; diagnostic endpoints removed).
 * - All apps, Live TV, and HDMI default to FREE until locked in TV-Lock Settings.
 * - Separate Live TV (tuner) vs HDMI input locking via hidden tv.window source telemetry,
 *   which also prevents Samsung's native Apps Store (org.volt.apps, signal=null) from being misidentified as Live TV.
 * - Dynamic discovery of installed user apps + automatic 13-digit Samsung Store ID resolution
 *   via /opt/dbspace/.webappservice.db (verified by name against :8001) — works on any Samsung Tizen TV.
 * - Per-app, Live TV & HDMI PIN locking (fast C++ OpenSSL PBKDF2-SHA256) with TizenTube/TizenBrew 2-stage support.
 * - Dynamic nativeID resolution (e.g. YouTube Cobalt) + eden_resume app restoration after PIN unlock.
 * - Native Samsung 123 / Farb-Pad OSD trigger via ApplicationControl ('org.tizen.function-osd', type=full, context=other).
 * - Bilingual support: English (default) & German ('en' | 'de'), switchable live in Settings.
 */
'use strict';

var http = require('http');
var url = require('url');
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');

var VERSION = '1.5.0';
var APP_ID = 'TVPinLock0.Lock';
var PKG_ID = 'TVPinLock0';
var LIVE_TV_ID = '__LIVE_TV__';
var HDMI_ID = '__HDMI__';
var PORT = parseInt(process.env.TVLOCK_PORT, 10) || 8145;
var REST_PORT = parseInt(process.env.TVLOCK_MOCK_8001_PORT, 10) || 8001;
var GUARD_TICK_MS = parseInt(process.env.TVLOCK_GUARD_TICK_MS, 10) || 1000;
var TWO_STAGE_MAX_WAIT_MS = parseInt(process.env.TVLOCK_TWO_STAGE_MS, 10) || 6500;
var STARTUP_GRACE_MS = parseInt(process.env.TVLOCK_STARTUP_GRACE_MS, 10) || 25000;
var POWER_CHECK_MIN_MS = parseInt(process.env.TVLOCK_POWER_CHECK_MS, 10) || (GUARD_TICK_MS < 500 ? 0 : 2500);
var DBSPACE_DIR = process.env.TVLOCK_DBSPACE_DIR || '/opt/dbspace';
var LEGACY_HASH_ROUNDS = 5000;
var PBKDF2_ROUNDS = 2000;
var FREE_TRIES = 5;
var FIRST_WAIT_MS = 30000;
var MAX_WAIT_MS = 300000;

// Fallback universal Samsung Store 13-digit REST IDs (only used if .webappservice.db didn't provide one)
var KNOWN_REST_BY_ID = {
    'org.tizen.netflix-app': '3201907018807',
    'org.tizen.primevideo': '3201910019365',
    'MCmYXNxgcu.DisneyPlus': '3201901017640',
    'com.samsung.tv.cobalt-yt': '111299001912',
    '9Ur5IzDKqV.TizenYouTube': '111299001912',
    'com.samsung.tv.aria-video': '3201807016597',
    'rJeHak5zRg.Spotify': '3201606009684',
    'kIciSQlYEM.plex': '3201512006963',
    'vbUQClczfR.Wuakitv': '3201511006428',
    'SrAoJxGQUf.ARD': '3201412000679',
    'yPSlpvfeTf.ZDFmediathek': '3201705012365',
    'IpIKeB3u2B.HDPlusConnect': '3201810017070',
    'KbRHmu0vrC.TVNOWPREMIUM': '3201908018988',
    'org.tizen.browser': '3201907018784'
};

var KNOWN_STORE_FALLBACKS = [
    { id: 'org.tizen.netflix-app', restId: '3201907018807', name: 'Netflix' },
    { id: 'org.tizen.primevideo', restId: '3201910019365', name: 'Prime Video' },
    { id: 'MCmYXNxgcu.DisneyPlus', restId: '3201901017640', name: 'Disney+' },
    { id: 'com.samsung.tv.cobalt-yt', restId: '111299001912', name: 'YouTube' },
    { id: 'com.samsung.tv.aria-video', restId: '3201807016597', name: 'Apple TV' },
    { id: 'rJeHak5zRg.Spotify', restId: '3201606009684', name: 'Spotify' }
];

// System / internal / factory / Samsung-helper app IDs to NEVER show in the lockable app list
var SYSTEM_APP_RE = /^(TVPinLock0\.|Ja2mti1oVw\.|EJZZ9Mr6D2\.|w2VwCK465D\.|qtMHjALHus\.|d0m1lV1nt2\.|tv6pbVMQFF\.|org\.tizen\.|org\.volt\.|com\.samsung\.|ise-default-tv|adplatform\.|capi-|comss|content-grab|ContentServiceManager|csapi-|dmr_service|ep-|gsl-|hdmicec|lib-|mobilebff|p2p-|rct-|samsung-|samsunghealth|tvs-lite|ug-|usb-sound)/i;

// Also filter Samsung helper/system apps by display name (e-Manual, Privacy, Device Care, etc.)
var SYSTEM_NAME_RE = /\b(e-?manual|privacy|datenschutz|device\s*care|tvdevicecare|smart\s*hub|system\s*update|software\s*update)\b/i;

// Two-stage debugger apps (TizenTube / TizenBrew) launch Stage 1, exit, then relaunch Stage 2 ~2s later
function isTwoStageApp(app) {
    if (!app) return false;
    var s = String(app.id || '') + ' ' + String(app.name || '');
    return /tizentube|tizenbrew|^xvvl3S1/i.test(s);
}

process.on('uncaughtException', function () {});

var DATA_CANDIDATES = (process.env.TVLOCK_STATE_DIR ? [process.env.TVLOCK_STATE_DIR] : []).concat([
    '/opt/usr/home/owner/apps_rw/' + PKG_ID + '/data',
    '/home/owner/apps_rw/' + PKG_ID + '/data',
    '/opt/usr/home/owner/apps_rw/' + PKG_ID,
    '/tmp'
]);

var DATA_DIR = '/tmp';
(function pickDataDir() {
    for (var i = 0; i < DATA_CANDIDATES.length; i++) {
        var dir = DATA_CANDIDATES[i];
        try {
            if (!fs.existsSync(dir)) {
                try { fs.mkdirSync(dir); } catch (e0) {}
            }
            var probe = path.join(dir, '.tvlock-probe');
            fs.writeFileSync(probe, 'ok');
            fs.unlinkSync(probe);
            DATA_DIR = dir;
            break;
        } catch (e) {}
    }
})();

var STATE_FILE = path.join(DATA_DIR, 'tvlock-state.json');

// Clean v2 config: English default, ALL apps, Live-TV & HDMI start FREE until locked by the parent
var config = {
    schema: 2,
    lang: 'en',            // 'en' (default) | 'de'
    salt: '',
    hash: '',
    kdf: 'pbkdf2',
    lockOnWake: true,
    lockAllTv: false,      // true = locks Live-TV + HDMI + ALL apps (including newly installed ones)
    lockLiveTv: false,     // true = locks Live-TV (tuner) on start/standby and when leaving an app
    lockHdmi: false,       // true = locks HDMI inputs when selected
    lockedApps: {},        // { '<appId>': true }
    lastLiveTvUnlockAt: 0  // prevents double-lock if Tizen restarts Guard shortly after Live-TV unlock
};

function loadConfig() {
    try {
        if (fs.existsSync(STATE_FILE)) {
            var raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
            if (raw && typeof raw === 'object') {
                config.salt = typeof raw.salt === 'string' ? raw.salt : '';
                config.hash = typeof raw.hash === 'string' ? raw.hash : '';
                config.kdf = typeof raw.kdf === 'string' ? raw.kdf : 'legacy';
                config.lockOnWake = raw.lockOnWake !== false;
                if (raw.lang === 'de' || raw.lang === 'en') {
                    config.lang = raw.lang;
                }
                if (raw.schema === 2) {
                    config.lockAllTv = !!raw.lockAllTv;
                    config.lockLiveTv = !!raw.lockLiveTv;
                    config.lockHdmi = !!raw.lockHdmi;
                    config.lockedApps = (raw.lockedApps && typeof raw.lockedApps === 'object') ? raw.lockedApps : {};
                    config.lastLiveTvUnlockAt = typeof raw.lastLiveTvUnlockAt === 'number' ? raw.lastLiveTvUnlockAt : 0;
                } else {
                    config.lockAllTv = false;
                    config.lockLiveTv = false;
                    config.lockHdmi = false;
                    config.lockedApps = {};
                    config.lastLiveTvUnlockAt = 0;
                }
            }
        }
    } catch (e) {}
}

function saveConfig() {
    try {
        var tmp = STATE_FILE + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { mode: 384 }); // 0600
        fs.renameSync(tmp, STATE_FILE);
    } catch (e) {
        try {
            fs.writeFileSync(STATE_FILE, JSON.stringify(config, null, 2));
        } catch (e2) {}
    }
}

function countLockedApps() {
    var n = 0;
    for (var k in config.lockedApps) {
        if (config.lockedApps[k]) n++;
    }
    return n;
}

function isLiveTvLocked() {
    return !!(config.lockAllTv || config.lockLiveTv);
}

function isHdmiLocked() {
    return !!(config.lockAllTv || config.lockHdmi);
}

function isAppLocked(appId) {
    if (!appId || appId === APP_ID) return false;
    if (appId === LIVE_TV_ID) return isLiveTvLocked();
    if (appId === HDMI_ID) return isHdmiLocked();
    if (config.lockAllTv) return true;
    return !!(config.lockedApps && config.lockedApps[appId]);
}

function hasAnyLockRule() {
    return !!(config.lockAllTv || config.lockLiveTv || config.lockHdmi || countLockedApps() > 0);
}

loadConfig();

// ---- Dynamic 13-digit Samsung Store ID Resolver (.webappservice.db + name check on :8001) -----
var dbStoreMap = {};

function extractAllStoreIdsByDistance(win, anchorPos) {
    var pairs = [];
    if (!win) return [];
    var re = /(?:^|[^0-9])((?:111|121|320|321)\d{8,10})(?=$|[^0-9])/g;
    var m;
    while ((m = re.exec(String(win))) !== null) {
        pairs.push({ id: m[1], dist: Math.abs(m.index - anchorPos) });
    }
    pairs.sort(function (a, b) { return a.dist - b.dist; });
    var out = [];
    for (var i = 0; i < pairs.length; i++) {
        if (out.indexOf(pairs[i].id) === -1) out.push(pairs[i].id);
    }
    return out;
}

function namesMatch(a, b) {
    var s1 = String(a || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    var s2 = String(b || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!s1 || !s2) return false;
    if (s1 === s2 || s1.indexOf(s2) !== -1 || s2.indexOf(s1) !== -1) return true;
    var w1 = s1.split(' ')[0];
    var w2 = s2.split(' ')[0];
    return !!(w1 && w2 && w1.length >= 3 && w1 === w2);
}

function scanSingleDbFile(fullPath, pkgIds) {
    var hits = 0;
    try {
        var st = fs.statSync(fullPath);
        if (!st || !st.isFile() || st.size === 0 || st.size > 12 * 1024 * 1024) return 0;
        var ascii = fs.readFileSync(fullPath).toString('binary').replace(/[^\x20-\x7e]+/g, ' ');
        for (var p = 0; p < pkgIds.length; p++) {
            var pid = pkgIds[p];
            var pos = ascii.indexOf(pid);
            while (pos !== -1) {
                var start = Math.max(0, pos - 160);
                var win = ascii.slice(start, Math.min(ascii.length, pos + 220));
                var sids = extractAllStoreIdsByDistance(win, pos - start);
                for (var s = 0; s < sids.length; s++) {
                    if (!dbStoreMap[pid]) dbStoreMap[pid] = [];
                    if (dbStoreMap[pid].indexOf(sids[s]) === -1) {
                        dbStoreMap[pid].push(sids[s]);
                        hits++;
                    }
                }
                pos = ascii.indexOf(pid, pos + pid.length);
            }
        }
    } catch (e) {}
    return hits;
}

function scanDbForStoreIds(pkgIds) {
    dbStoreMap = {};
    // Fast path: .webappservice.db (~61 KB on Tizen) holds exact Store IDs for all installed web apps!
    var fastHits = scanSingleDbFile(path.join(DBSPACE_DIR, '.webappservice.db'), pkgIds);
    if (fastHits > 0) return;

    // Fallback for other Tizen generations where the DB may have another name
    try {
        var entries = fs.readdirSync(DBSPACE_DIR);
        for (var i = 0; i < entries.length; i++) {
            var fn = entries[i];
            if (!/\.db$/i.test(fn) || /Backup|webappservice/i.test(fn)) continue;
            if (/AppBinaryManager|dtapps|app_info|widget|store/i.test(fn)) {
                scanSingleDbFile(path.join(DBSPACE_DIR, fn), pkgIds);
            }
        }
    } catch (e0) {}
}

function getDynamicStoreCandidates(appObj) {
    var id = appObj.id;
    var pkg = String(id).split('.')[0];
    var cands = [];
    function add(v) {
        if (v && cands.indexOf(v) === -1) cands.push(v);
    }
    // Official Public API metadata lookup (works even on newer Tizen 7/8/9 if /opt/dbspace is restricted)
    if (typeof tizen !== 'undefined' && tizen.application && tizen.application.getAppMetaData) {
        try {
            var meta = tizen.application.getAppMetaData(id) || [];
            for (var m = 0; m < meta.length; m++) {
                if (meta[m] && meta[m].key === 'http://samsung.com/tv/metadata/app.id' && meta[m].value) {
                    add(String(meta[m].value));
                }
            }
        } catch (eM) {}
    }
    var arr1 = dbStoreMap[id] || [];
    for (var i = 0; i < arr1.length; i++) add(arr1[i]);
    if (pkg && pkg !== 'org' && pkg !== 'com') {
        var arr2 = dbStoreMap[pkg] || [];
        for (var j = 0; j < arr2.length; j++) add(arr2[j]);
    }
    if (KNOWN_REST_BY_ID[id]) add(KNOWN_REST_BY_ID[id]);
    return cands;
}

// ---- Installed User App Discovery (100% dynamic via getAppsInfo + Store ID verification) ------
var userApps = []; // [{ id, name, restId }]
var userAppsById = {};
var lastAppScanAt = 0;
var appScanInFlight = false;
var appScanWaiters = [];

function rebuildAppIndex() {
    userAppsById = {};
    for (var i = 0; i < userApps.length; i++) {
        userAppsById[userApps[i].id] = userApps[i];
        if (userApps[i].restId) userAppsById[userApps[i].restId] = userApps[i];
    }
}

function isCandidateUserApp(id, name) {
    if (!id) return false;
    if (KNOWN_REST_BY_ID[id]) return true;
    if (SYSTEM_APP_RE.test(id)) return false;
    if (/(service|daemon|preview|dummy|agent|helper)/i.test(id)) return false;
    if (name && SYSTEM_NAME_RE.test(String(name))) return false;
    return true;
}

function findAppMeta(appId) {
    if (!appId || appId === LIVE_TV_ID || appId === HDMI_ID) return null;
    if (userAppsById[appId]) return userAppsById[appId];
    return { id: appId, name: appId, restId: KNOWN_REST_BY_ID[appId] || '' };
}

function probeRestIdForApp(app, done) {
    var tryIds = [];
    if (app.storeCandidates && app.storeCandidates.length) {
        for (var i = 0; i < app.storeCandidates.length; i++) {
            if (tryIds.indexOf(app.storeCandidates[i]) === -1) tryIds.push(app.storeCandidates[i]);
        }
    }
    if (KNOWN_REST_BY_ID[app.id] && tryIds.indexOf(KNOWN_REST_BY_ID[app.id]) === -1) {
        tryIds.push(KNOWN_REST_BY_ID[app.id]);
    }
    if (!app.installedVerified && tryIds.indexOf(app.id) === -1) {
        tryIds.push(app.id);
    }

    function next(idx) {
        if (idx >= tryIds.length) return done();
        var rid = tryIds[idx];
        localGetJson('/api/v2/applications/' + encodeURIComponent(rid), function (info) {
            if (info && typeof info.running === 'boolean') {
                var isKnown = (KNOWN_REST_BY_ID[app.id] === rid) || (rid === app.id);
                if (!isKnown && app.installedVerified && app.name && info.name && !namesMatch(info.name, app.name)) {
                    return next(idx + 1);
                }
                app.restId = rid;
                app.trackable = true;
                app.installedVerified = true;
                if (info.name && (!app.name || app.name === app.id)) app.name = info.name;
                return done();
            }
            next(idx + 1);
        }, 900);
    }
    next(0);
}

function sortUserApps(list) {
    var priority = {
        'xvvl3S1TT1.TizenTubeStandalone': 1,
        'org.tizen.netflix-app': 2,
        'MCmYXNxgcu.DisneyPlus': 3,
        'org.tizen.primevideo': 4,
        'com.samsung.tv.cobalt-yt': 5,
        '9Ur5IzDKqV.TizenYouTube': 5,
        'KbRHmu0vrC.TVNOWPREMIUM': 6,
        'IpIKeB3u2B.HDPlusConnect': 7
    };
    list.sort(function (a, b) {
        var pa = priority[a.id] || 50;
        var pb = priority[b.id] || 50;
        if (pa !== pb) return pa - pb;
        return String(a.name || a.id).toLowerCase().localeCompare(String(b.name || b.id).toLowerCase());
    });
}

function flushAppScanWaiters() {
    var list = appScanWaiters.slice(0);
    appScanWaiters = [];
    for (var i = 0; i < list.length; i++) {
        try { list[i](); } catch (e) {}
    }
}

function discoverUserApps(cb, force) {
    if (!force && userApps.length > 0 && (Date.now() - lastAppScanAt < 10000)) {
        if (cb) cb();
        return;
    }
    if (cb) appScanWaiters.push(cb);
    if (appScanInFlight) return;
    appScanInFlight = true;

    var rawList = [];
    var seenId = {};

    function addApp(id, name, restId, verifiedInstalled, storeCands) {
        if (!id || seenId[id]) return;
        seenId[id] = true;
        var resolvedRest = restId || KNOWN_REST_BY_ID[id] || id;
        rawList.push({
            id: id,
            name: (name && String(name).trim()) ? String(name).trim() : id,
            restId: resolvedRest,
            storeCandidates: storeCands || [],
            trackable: !!verifiedInstalled,
            installedVerified: !!verifiedInstalled
        });
    }

    function finishProbing() {
        var needProbe = [];
        for (var p = 0; p < rawList.length; p++) {
            if (!rawList[p].installedVerified || (rawList[p].storeCandidates && rawList[p].storeCandidates.length > 0)) {
                needProbe.push(rawList[p]);
            }
        }
        var idx = 0;
        var active = 0;
        var finished = false;
        function finalize() {
            if (finished) return;
            finished = true;
            var filtered = [];
            var seenRest = {};
            var seenName = {};
            for (var j = 0; j < rawList.length; j++) {
                var r = rawList[j];
                if (!r.installedVerified || !r.trackable) continue;
                if (SYSTEM_NAME_RE.test(String(r.name || ''))) continue;
                if (r.restId && seenRest[r.restId]) continue;
                var normName = String(r.name || '').toLowerCase();
                if (normName && seenName[normName]) continue;
                if (r.restId) seenRest[r.restId] = true;
                if (normName) seenName[normName] = true;
                filtered.push({
                    id: r.id,
                    name: r.name,
                    restId: r.restId
                });
            }
            sortUserApps(filtered);
            userApps = filtered;
            rebuildAppIndex();
            lastAppScanAt = Date.now();
            appScanInFlight = false;
            flushAppScanWaiters();
        }
        function pump() {
            while (active < 4 && idx < needProbe.length) {
                active++;
                var item = needProbe[idx++];
                probeRestIdForApp(item, function () {
                    active--;
                    if (idx >= needProbe.length && active === 0) {
                        finalize();
                    } else {
                        pump();
                    }
                });
            }
            if (needProbe.length === 0 && active === 0) {
                finalize();
            }
        }
        pump();
    }

    if (typeof tizen !== 'undefined' && tizen.application && tizen.application.getAppsInfo) {
        try {
            tizen.application.getAppsInfo(function (apps) {
                var candApps = [];
                var candPkgs = [];
                for (var i = 0; i < apps.length; i++) {
                    var a = apps[i];
                    if (!a || !a.id) continue;
                    if (!a.show && !KNOWN_REST_BY_ID[a.id]) continue;
                    if (!isCandidateUserApp(a.id, a.name)) continue;
                    candApps.push(a);
                    candPkgs.push(a.id);
                    var pkg = String(a.id).split('.')[0];
                    if (pkg && pkg !== a.id && pkg !== 'org' && pkg !== 'com') candPkgs.push(pkg);
                }
                scanDbForStoreIds(candPkgs);
                for (var c = 0; c < candApps.length; c++) {
                    var ca = candApps[c];
                    var cands = getDynamicStoreCandidates(ca);
                    addApp(ca.id, ca.name, KNOWN_REST_BY_ID[ca.id] || ca.id, true, cands);
                }
                for (var k = 0; k < KNOWN_STORE_FALLBACKS.length; k++) {
                    var fb = KNOWN_STORE_FALLBACKS[k];
                    addApp(fb.id, fb.name, fb.restId, false);
                }
                finishProbing();
            }, function () {
                for (var k2 = 0; k2 < KNOWN_STORE_FALLBACKS.length; k2++) {
                    addApp(KNOWN_STORE_FALLBACKS[k2].id, KNOWN_STORE_FALLBACKS[k2].name, KNOWN_STORE_FALLBACKS[k2].restId, false);
                }
                finishProbing();
            });
            return;
        } catch (e) {}
    }

    for (var k3 = 0; k3 < KNOWN_STORE_FALLBACKS.length; k3++) {
        addApp(KNOWN_STORE_FALLBACKS[k3].id, KNOWN_STORE_FALLBACKS[k3].name, KNOWN_STORE_FALLBACKS[k3].restId, false);
    }
    finishProbing();
}

// ---- Native Samsung 123 / Farb-Pad OSD trigger (exact Q800T key_filter args) ------------------
var lastOsdAt = 0;
function openNative123Osd(cb) {
    var now = Date.now();
    if (now - lastOsdAt < 250) {
        if (cb) cb(false, 'debounced');
        return;
    }
    lastOsdAt = now;
    if (typeof tizen === 'undefined' || !tizen.application) {
        if (cb) cb(false, 'no_tizen_api');
        return;
    }
    try {
        var ctrl = new tizen.ApplicationControl(
            'http://tizen.org/appcontrol/operation/default',
            null,
            null,
            null,
            [
                new tizen.ApplicationControlData('type', ['full']),
                new tizen.ApplicationControlData('context', ['other'])
            ]
        );
        tizen.application.launchAppControl(ctrl, 'org.tizen.function-osd', function () {
            if (cb) cb(true, 'osd_ok');
        }, function (err) {
            if (cb) cb(false, err && err.message ? err.message : 'err');
        });
    } catch (e) {
        if (cb) cb(false, 'throw');
    }
}

// ---- PIN Crypto ------------------------------------------------------------------------------
function hasPin() {
    return !!(config.salt && config.hash);
}

function newSalt() {
    return crypto.randomBytes(16).toString('hex');
}

function hashPinFast(pin, salt) {
    try {
        return crypto.pbkdf2Sync(String(pin), String(salt), PBKDF2_ROUNDS, 32, 'sha256').toString('hex');
    } catch (e) {
        var cur = String(pin);
        for (var i = 0; i < 80; i++) {
            cur = crypto.createHmac('sha256', salt).update(cur).digest('hex');
        }
        return cur;
    }
}

function hashPinLegacy(pin, salt) {
    var cur = String(pin);
    for (var i = 0; i < LEGACY_HASH_ROUNDS; i++) {
        cur = crypto.createHmac('sha256', salt).update(cur).digest('hex');
    }
    return cur;
}

function safeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    var diff = 0;
    for (var i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
}

function verifyStoredPin(pin) {
    var s = String(pin || '');
    if (config.kdf === 'pbkdf2') {
        return safeEqual(hashPinFast(s, config.salt), config.hash);
    }
    if (safeEqual(hashPinLegacy(s, config.salt), config.hash)) {
        config.salt = newSalt();
        config.hash = hashPinFast(s, config.salt);
        config.kdf = 'pbkdf2';
        saveConfig();
        return true;
    }
    return false;
}

function validPin(pin) {
    return typeof pin === 'string' && /^[0-9]{4}$/.test(pin);
}

function isLoopback(req) {
    var sock = (req && (req.socket || req.connection)) || null;
    var addr = (sock && sock.remoteAddress) ? String(sock.remoteAddress) : '';
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

// ---- Runtime Lock & Guard State Machine ------------------------------------------------------
var recentlyUnlockedLiveTv = config.lastLiveTvUnlockAt > 0 && (Date.now() - config.lastLiveTvUnlockAt < 35000);
var sessionMode = (hasPin() && config.lockOnWake && isLiveTvLocked() && !recentlyUnlockedLiveTv)
    ? 'locked'
    : 'watch';
// Tracks the single currently-unlocked video input for this continuous viewing session:
// null = none unlocked, 'tv' = Live TV only, 'hdmi' = HDMI only, 'pending' = binds to first seen input after generic unlock
var unlockedInput = recentlyUnlockedLiveTv ? 'pending' : null;
var blockedSource = (sessionMode === 'locked')
    ? ((isLiveTvLocked() && isHdmiLocked()) ? 'any' : 'tv')
    : null; // 'tv' | 'hdmi' | 'any' | null
var tvSource = { type: '', number: 0, signal: null, updatedAt: 0 };
var guardMsgPort = null;
var msgPortWaiters = [];
var allowedApp = null;       // { id, name, restId } when sessionMode === 'single-app'
var blockedApp = null;       // { id, name, restId } when lock triggered by a specific app
var pendingTwoStage = null;  // { app, firstSeenAt, sawGap, gapStartedAt }
var allowGraceUntil = 0;
var allowMinHoldUntil = 0;
var allowTwoStageUntil = 0;
var seenAllowedVisible = false;
var awayMisses = 0;
var liveTvMisses = 0;

function isFreshSource(maxAgeMs) {
    return tvSource.updatedAt > 0 && (Date.now() - tvSource.updatedAt < (maxAgeMs || 8000));
}

function initGuardMessagePort() {
    if (guardMsgPort) return;
    if (typeof tizen === 'undefined' || !tizen.messageport || !tizen.messageport.requestLocalMessagePort) return;
    try {
        guardMsgPort = tizen.messageport.requestLocalMessagePort('TVLOCK_GUARD');
        guardMsgPort.addMessagePortListener(function (data) {
            try {
                var raw = null;
                for (var i = 0; i < (data || []).length; i++) {
                    if (data[i] && data[i].key === 'json' && data[i].value) {
                        raw = JSON.parse(data[i].value);
                        break;
                    }
                }
                if (raw && typeof raw === 'object' && !raw.visible && !raw.error) {
                    tvSource = {
                        type: raw.type ? String(raw.type).toUpperCase() : '',
                        number: typeof raw.number === 'number' ? raw.number : (parseInt(raw.number, 10) || 0),
                        signal: (typeof raw.signal === 'boolean') ? raw.signal : null,
                        updatedAt: Date.now()
                    };
                }
            } catch (e) {}
            var w = msgPortWaiters.slice(0);
            msgPortWaiters = [];
            for (var j = 0; j < w.length; j++) {
                try { w[j](); } catch (e2) {}
            }
        });
    } catch (e0) {
        guardMsgPort = null;
    }
}

// Actively wakes the hidden TVPinLock0.Lock WebView over Tizen MessagePort (works even when Chromium 69 throttles timers!)
function queryTvSourceViaMessagePort(cb, forceFresh) {
    if (!forceFresh && isFreshSource(2500)) return cb();
    if (!guardMsgPort) initGuardMessagePort();
    if (!guardMsgPort || typeof tizen === 'undefined' || !tizen.messageport || !tizen.messageport.requestRemoteMessagePort) {
        return cb();
    }
    var done = false;
    var timer = null;
    function fin() {
        if (done) return;
        done = true;
        if (timer) { clearTimeout(timer); timer = null; }
        var wIdx = msgPortWaiters.indexOf(fin);
        if (wIdx !== -1) msgPortWaiters.splice(wIdx, 1);
        cb();
    }
    msgPortWaiters.push(fin);
    timer = setTimeout(fin, 4500);
    try {
        var remote = tizen.messageport.requestRemoteMessagePort(APP_ID, 'TVLOCK_UI');
        remote.sendMessage([{ key: 'cmd', value: 'getSource' }], guardMsgPort);
    } catch (e) {
        fin();
    }
}

// Distinguishes Live TV tuner ('tv'), HDMI inputs ('hdmi'), and non-:8001 system overlays
// such as Samsung's native Apps Store org.volt.apps ('overlay', where tvwindow signal is null).
function detectActiveInput() {
    if (!isFreshSource()) return 'unknown';
    if (tvSource.signal === null) return 'overlay';
    if (tvSource.type === 'HDMI') return 'hdmi';
    if (tvSource.type === 'TV') return 'tv';
    return 'unknown';
}

function updateUnlockedInput(inp) {
    if (inp === 'tv' || inp === 'hdmi') {
        if (unlockedInput === 'pending') {
            unlockedInput = inp;
        } else if (unlockedInput && unlockedInput !== inp) {
            unlockedInput = null;
        }
    }
}

function shouldLockActiveInput() {
    var inp = detectActiveInput();
    if (inp === 'overlay') return null;
    if (inp === 'hdmi') {
        if (!isHdmiLocked()) return null;
        return (unlockedInput === 'hdmi' || unlockedInput === 'pending') ? null : 'hdmi';
    }
    if (inp === 'tv') {
        if (!isLiveTvLocked()) return null;
        return (unlockedInput === 'tv' || unlockedInput === 'pending') ? null : 'tv';
    }
    if (unlockedInput === 'pending') return null;
    return (isLiveTvLocked() && unlockedInput !== 'tv') ? 'tv' : null;
}

var wrongTries = 0;
var waitUntil = 0;
var guardTimer = null;
var sleepTimer = null;
var awayTimer = null;
var guardBusy = false;
var guardBusySince = 0;
var lastLaunchAt = 0;
var lastLaunchCooldown = 0;
var lastTickAt = Date.now();
var lastPowerState = 'on';
var lastPowerCheckAt = 0;
var unreachableSince = 0;
var powerListenerAttached = false;

function isLocked() {
    return hasPin() && sessionMode === 'locked';
}

function waitLeftMs() {
    var d = waitUntil - Date.now();
    return d > 0 ? d : 0;
}

function calcWaitMs(wrong) {
    if (wrong < FREE_TRIES) return 0;
    var shift = wrong - FREE_TRIES;
    if (shift > 8) shift = 8;
    var w = FIRST_WAIT_MS * Math.pow(2, shift);
    return w > MAX_WAIT_MS ? MAX_WAIT_MS : w;
}

function localGetJson(urlPath, cb, timeoutMs) {
    var done = false;
    var hardTimer = null;
    function fin(obj) {
        if (done) return;
        done = true;
        if (hardTimer) { clearTimeout(hardTimer); hardTimer = null; }
        cb(obj);
    }
    try {
        var req = http.get({
            host: '127.0.0.1',
            port: REST_PORT,
            path: urlPath,
            agent: false,
            headers: { 'Cache-Control': 'no-cache', 'Connection': 'close' }
        }, function (res) {
            var body = '';
            res.setEncoding('utf8');
            res.on('data', function (chunk) { body += chunk; });
            res.on('end', function () {
                if (res.statusCode !== 200) return fin(null);
                try { fin(JSON.parse(body)); } catch (e) { fin(null); }
            });
            res.on('close', function () { fin(null); });
            res.on('error', function () { fin(null); });
        });
        hardTimer = setTimeout(function () {
            try { req.abort(); } catch (e) {}
            fin(null);
        }, timeoutMs || 1200);
        req.on('error', function () { fin(null); });
    } catch (e) {
        fin(null);
    }
}

function localRestLaunchApp(targetId) {
    try {
        var req = http.request({
            host: '127.0.0.1',
            port: REST_PORT,
            path: '/api/v2/applications/' + encodeURIComponent(targetId || APP_ID),
            method: 'POST'
        }, function (res) {
            res.on('data', function () {});
        });
        req.setTimeout(1500, function () { try { req.abort(); } catch (e) {} });
        req.on('error', function () {});
        req.end();
    } catch (e) {}
}

function resolveNativeAppId(appId) {
    if (!appId || typeof tizen === 'undefined' || !tizen.application || !tizen.application.getAppMetaData) {
        return '';
    }
    try {
        var meta = tizen.application.getAppMetaData(appId) || [];
        for (var i = 0; i < meta.length; i++) {
            if (meta[i] && meta[i].key === 'http://samsung.com/tv/metadata/nativeID' && meta[i].value) {
                return String(meta[i].value);
            }
        }
    } catch (e) {}
    return '';
}

function launchTargetApp(app) {
    if (!app || !app.id) return;
    if (typeof tizen !== 'undefined' && tizen.application) {
        var nativeId = resolveNativeAppId(app.id);
        var fallbackLaunch = function () {
            try {
                tizen.application.launch(nativeId || app.id, function () {}, function () {
                    if (nativeId && nativeId !== app.id) {
                        try {
                            tizen.application.launch(app.id, function () {}, function () {
                                if (app.restId) localRestLaunchApp(app.restId);
                            });
                        } catch (e2) {
                            if (app.restId) localRestLaunchApp(app.restId);
                        }
                    } else if (app.restId) {
                        localRestLaunchApp(app.restId);
                    }
                });
            } catch (e1) {
                if (app.restId) localRestLaunchApp(app.restId);
            }
        };

        // Cobalt / native-backed wrapper apps (e.g. YouTube -> com.samsung.tv.cobalt-yt) launch directly via nativeID
        if (nativeId && nativeId !== app.id) {
            fallbackLaunch();
            return;
        }

        // Standard & already-running background apps (Plex, Internet, Disney+, TizenTube Stage 2, etc.):
        // Try eden_resume first so already-loaded apps come straight back to foreground without reloading!
        try {
            var ctrl = new tizen.ApplicationControl('http://samsung.com/appcontrol/operation/eden_resume');
            tizen.application.launchAppControl(ctrl, app.id, function () {
                // For regular apps, verify visibility after 750ms and fall back to launch() if app ignored eden_resume
                if (!isTwoStageApp(app) && app.restId) {
                    setTimeout(function () {
                        if (seenAllowedVisible || sessionMode !== 'single-app' || !allowedApp || allowedApp.id !== app.id) return;
                        readAppRestState(app.restId, function (st) {
                            if (seenAllowedVisible || sessionMode !== 'single-app' || !allowedApp || allowedApp.id !== app.id) return;
                            if (!st || !st.visible) {
                                fallbackLaunch();
                            }
                        });
                    }, 1200);
                }
            }, function () {
                fallbackLaunch();
            });
            return;
        } catch (e0) {
            fallbackLaunch();
            return;
        }
    }
    if (app.restId) localRestLaunchApp(app.restId);
}

function readPowerState(cb) {
    localGetJson('/api/v2/', function (info) {
        var ps = (info && info.device && info.device.PowerState)
            ? String(info.device.PowerState).toLowerCase()
            : 'unreachable';
        if (ps !== lastPowerState) {
            if (ps === 'unreachable') {
                unreachableSince = Date.now();
            } else if (ps === 'on' && lastPowerState === 'unreachable' && unreachableSince > 0 && (Date.now() - unreachableSince >= 3000)) {
                unreachableSince = 0;
                lastPowerState = ps;
                if (hasPin() && config.lockOnWake) {
                    enterWakeLockState();
                }
                return cb(ps);
            } else {
                unreachableSince = 0;
            }
            lastPowerState = ps;
        }
        cb(ps);
    }, 1000);
}

function attachPowerListener() {
    if (powerListenerAttached) return;
    if (typeof tizen === 'undefined' || !tizen.power || !tizen.power.setScreenStateChangeListener) return;
    try {
        tizen.power.setScreenStateChangeListener(function (prevState, changedState) {
            if (!hasPin() || !config.lockOnWake) return;
            var cur = String(changedState || '').toUpperCase();
            if (cur === 'SCREEN_OFF') {
                enterWakeLockState();
            } else if (cur === 'SCREEN_NORMAL' && String(prevState || '').toUpperCase() === 'SCREEN_OFF') {
                enterWakeLockState();
            }
        });
        powerListenerAttached = true;
    } catch (e) {}
}

function readAppRestState(restId, cb) {
    if (!restId) return cb(null);
    localGetJson('/api/v2/applications/' + encodeURIComponent(restId), function (info) {
        if (info && typeof info.running === 'boolean') {
            cb({ running: info.running, visible: !!info.visible });
        } else {
            cb(null);
        }
    }, 1100);
}

function bringLockToFront(runningHint) {
    var now = Date.now();
    var minGap = runningHint ? 1600 : 3200;
    if (now - lastLaunchAt < (lastLaunchCooldown || minGap)) return;
    lastLaunchAt = now;
    lastLaunchCooldown = minGap;
    if (typeof tizen !== 'undefined' && tizen.application) {
        try {
            if (runningHint) {
                var ctrl = new tizen.ApplicationControl('http://samsung.com/appcontrol/operation/eden_resume');
                tizen.application.launchAppControl(ctrl, APP_ID, function () {}, function () {
                    try { tizen.application.launch(APP_ID, function () {}, function () { localRestLaunchApp(APP_ID); }); } catch (e2) { localRestLaunchApp(APP_ID); }
                });
            } else {
                tizen.application.launch(APP_ID, function () {}, function () { localRestLaunchApp(APP_ID); });
            }
            return;
        } catch (e) {}
    }
    localRestLaunchApp(APP_ID);
}

function enterLockedState(triggerApp, sourceKind) {
    sessionMode = 'locked';
    allowedApp = null;
    blockedApp = triggerApp || null;
    blockedSource = triggerApp ? null : (sourceKind || 'any');
    pendingTwoStage = null;
    seenAllowedVisible = false;
    awayMisses = 0;
    liveTvMisses = 0;
    lastLaunchAt = 0;
    lastLaunchCooldown = 0;
    unlockedInput = null;
    if (!triggerApp && config.lastLiveTvUnlockAt) {
        config.lastLiveTvUnlockAt = 0;
        saveConfig();
    }
    syncTimers();
    guardStep();
}

function clearActiveBlock() {
    allowedApp = null;
    blockedApp = null;
    blockedSource = null;
    pendingTwoStage = null;
}

function enterWakeLockState() {
    if (!hasPin() || !config.lockOnWake) return;
    discoverUserApps(null, true);
    clearActiveBlock();
    unlockedInput = null;
    if (config.lastLiveTvUnlockAt) {
        config.lastLiveTvUnlockAt = 0;
        saveConfig();
    }
    // If both Live TV and HDMI are locked (e.g. Lock All Apps), lock immediately on wake.
    // If only ONE of Live TV / HDMI is locked (e.g. Live TV locked, HDMI/AVR free), check the
    // active input first via watch mode + MessagePort so waking on HDMI doesn't falsely lock Live TV.
    if (isLiveTvLocked() && isHdmiLocked()) {
        enterLockedState(null, 'any');
    } else if (isLiveTvLocked() || isHdmiLocked()) {
        if (isFreshSource()) {
            var wakeLockInput = shouldLockActiveInput();
            if (wakeLockInput) {
                enterLockedState(null, wakeLockInput);
                return;
            }
        }
        sessionMode = 'watch';
        liveTvMisses = 0;
        syncTimers();
        setTimeout(guardStep, 150);
    } else {
        sessionMode = 'watch';
        syncTimers();
    }
}

// Parallel-batched scan of ALL userApps (locked apps FIRST, then free apps) so locked apps trigger fast
// while keeping concurrency gentle (4) for Samsung's single-threaded :8001 HTTP daemon under heavy load.
function scanVisibleUserApp(cb) {
    var lockedList = [];
    var freeList = [];
    for (var i = 0; i < userApps.length; i++) {
        if (!userApps[i].restId) continue;
        if (isAppLocked(userApps[i].id)) lockedList.push(userApps[i]);
        else freeList.push(userApps[i]);
    }
    var list = lockedList.concat(freeList);
    if (list.length === 0) return cb(null);

    var idx = 0;
    var active = 0;
    var done = false;

    function finish(app) {
        if (done) return;
        done = true;
        cb(app);
    }

    function pump() {
        while (!done && active < 4 && idx < list.length) {
            active++;
            (function (app) {
                readAppRestState(app.restId, function (st) {
                    active--;
                    if (!done && st && st.running && st.visible) {
                        return finish(app);
                    }
                    if (!done) {
                        if (idx >= list.length && active === 0) {
                            finish(null);
                        } else {
                            pump();
                        }
                    }
                });
            })(list[idx++]);
        }
    }
    pump();
}

function readPowerStateThrottled(cb) {
    var now = Date.now();
    if (POWER_CHECK_MIN_MS > 0 && lastPowerState === 'on' && (now - lastPowerCheckAt < POWER_CHECK_MIN_MS)) {
        return cb('on');
    }
    lastPowerCheckAt = now;
    readPowerState(cb);
}

function guardStep() {
    if (!hasPin()) return;
    if (guardBusy && (Date.now() - guardBusySince < 12000)) return;
    if (sessionMode === 'parent-free') return;

    guardBusy = true;
    guardBusySince = Date.now();
    readPowerStateThrottled(function (ps) {
        if (ps === 'standby' || ps === 'off' || ps === 'suspend') {
            guardBusy = false;
            if (config.lockOnWake && (sessionMode !== 'locked' || unlockedInput !== null)) {
                enterWakeLockState();
            }
            return;
        }
        if (ps === 'unreachable') {
            guardBusy = false;
            return;
        }

        // Case 1: Lock screen must stay in front
        if (sessionMode === 'locked') {
            readAppRestState(APP_ID, function (st) {
                guardBusy = false;
                if (sessionMode !== 'locked') return;
                if (st && st.running && st.visible) return;
                bringLockToFront(st ? st.running : false);
            });
            return;
        }

        // Case 2: Single-App unlocked -> watch ONLY allowedApp; leaving revokes access!
        if (sessionMode === 'single-app' && allowedApp) {
            var curAllowed = allowedApp;
            readAppRestState(curAllowed.restId, function (st) {
                guardBusy = false;
                if (sessionMode !== 'single-app' || !allowedApp || allowedApp.id !== curAllowed.id) return;

                var isVisible = !!(st && st.running && st.visible);
                if (isVisible) {
                    seenAllowedVisible = true;
                    awayMisses = 0;
                    return;
                }

                var nowG = Date.now();
                if (nowG < allowMinHoldUntil || (!seenAllowedVisible && nowG < allowGraceUntil) || (isTwoStageApp(curAllowed) && nowG < allowTwoStageUntil)) {
                    awayMisses = 0;
                    return;
                }

                awayMisses++;
                if (awayMisses >= 2) {
                    allowedApp = null;
                    awayMisses = 0;
                    seenAllowedVisible = false;
                    guardBusy = true;
                    guardBusySince = Date.now();
                    scanVisibleUserApp(function (visApp) {
                        guardBusy = false;
                        if (sessionMode !== 'single-app') return;
                        if (visApp) {
                            if (isAppLocked(visApp.id)) {
                                if (isTwoStageApp(visApp)) {
                                    sessionMode = 'watch';
                                    pendingTwoStage = { app: visApp, firstSeenAt: Date.now(), sawGap: false, gapStartedAt: 0 };
                                    syncTimers();
                                } else {
                                    enterLockedState(visApp);
                                }
                            } else {
                                sessionMode = 'watch';
                                liveTvMisses = 0;
                                syncTimers();
                            }
                            return;
                        }
                        // Always hand off to watch mode so liveTvMisses debounce & fresh /source telemetry
                        // prevent false Live-TV locks when transitioning from an app into Samsung Apps (org.volt.apps) or HDMI.
                        sessionMode = 'watch';
                        liveTvMisses = 0;
                        syncTimers();
                    });
                }
            });
            return;
        }

        // Case 3: Watch mode -> detect BOTH locked apps and free apps accurately
        if (sessionMode === 'watch') {
            scanVisibleUserApp(function (visApp) {
                if (sessionMode !== 'watch') {
                    guardBusy = false;
                    return;
                }

                if (visApp && !isAppLocked(visApp.id)) {
                    guardBusy = false;
                    liveTvMisses = 0;
                    unlockedInput = null;
                    if (pendingTwoStage && (Date.now() - pendingTwoStage.firstSeenAt > TWO_STAGE_MAX_WAIT_MS * 2)) {
                        pendingTwoStage = null;
                    }
                    return;
                }

                if (visApp && isAppLocked(visApp.id)) {
                    guardBusy = false;
                    liveTvMisses = 0;
                    unlockedInput = null;
                    if (isTwoStageApp(visApp)) {
                        var now = Date.now();
                        if (!pendingTwoStage || pendingTwoStage.app.id !== visApp.id) {
                            pendingTwoStage = { app: visApp, firstSeenAt: now, sawGap: false, gapStartedAt: 0 };
                            return;
                        }
                        if (pendingTwoStage.sawGap || (now - pendingTwoStage.firstSeenAt >= TWO_STAGE_MAX_WAIT_MS)) {
                            pendingTwoStage = null;
                            enterLockedState(visApp);
                            return;
                        }
                        return;
                    }
                    pendingTwoStage = null;
                    enterLockedState(visApp);
                    return;
                }

                if (pendingTwoStage) {
                    var nowGap = Date.now();
                    if (!pendingTwoStage.sawGap) {
                        pendingTwoStage.sawGap = true;
                        pendingTwoStage.gapStartedAt = nowGap;
                    } else if (nowGap - pendingTwoStage.gapStartedAt > TWO_STAGE_MAX_WAIT_MS) {
                        pendingTwoStage = null;
                    }
                }

                if (!pendingTwoStage && (isLiveTvLocked() || isHdmiLocked())) {
                    readAppRestState(APP_ID, function (lockSt) {
                        if (sessionMode !== 'watch') {
                            guardBusy = false;
                            return;
                        }
                        if (lockSt && lockSt.running && lockSt.visible) {
                            guardBusy = false;
                            liveTvMisses = 0;
                            return;
                        }
                        function evalInputLock() {
                            guardBusy = false;
                            if (sessionMode !== 'watch') return;
                            var inp = detectActiveInput();
                            updateUnlockedInput(inp);
                            var recheckLock = shouldLockActiveInput();
                            if (!recheckLock) {
                                liveTvMisses = 0;
                                return;
                            }
                            liveTvMisses++;
                            if (liveTvMisses >= 2) {
                                liveTvMisses = 0;
                                enterLockedState(null, recheckLock);
                            }
                        }
                        if (lockSt && lockSt.running) {
                            queryTvSourceViaMessagePort(evalInputLock, liveTvMisses > 0 || unlockedInput === 'pending');
                        } else {
                            evalInputLock();
                        }
                    });
                    return;
                }

                guardBusy = false;
                liveTvMisses = 0;
            });
            return;
        }

        guardBusy = false;
    });
}

function syncTimers() {
    var needGuard = hasPin() && (sessionMode === 'locked' || sessionMode === 'single-app' || (sessionMode === 'watch' && hasAnyLockRule()));
    if (needGuard) {
        if (!guardTimer) {
            guardTimer = setInterval(guardStep, GUARD_TICK_MS);
        }
    } else {
        if (guardTimer) {
            clearInterval(guardTimer);
            guardTimer = null;
        }
    }
    if (!sleepTimer) {
        lastTickAt = Date.now();
        sleepTimer = setInterval(function () {
            var now = Date.now();
            var gap = now - lastTickAt;
            lastTickAt = now;
            if (gap > 7500 && hasPin() && config.lockOnWake) {
                enterWakeLockState();
                return;
            }
            if (hasPin() && config.lockOnWake && (sessionMode !== 'locked' || unlockedInput !== null)) {
                readPowerState(function (ps) {
                    if (ps === 'standby' || ps === 'off' || ps === 'suspend') {
                        enterWakeLockState();
                    }
                });
            }
        }, 3000);
    }
}

function readBody(req, cb) {
    var body = '';
    req.setEncoding('utf8');
    req.on('data', function (chunk) {
        if (body.length < 8192) body += chunk;
    });
    req.on('end', function () {
        if (!body) return cb({});
        try { cb(JSON.parse(body)); } catch (e) { cb({}); }
    });
}

function sendJson(res, code, obj) {
    var payload = JSON.stringify(obj);
    res.writeHead(code, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Cache-Control': 'no-store'
    });
    res.end(payload);
}

function checkPinOrDelay(pin, res) {
    if (waitLeftMs() > 0) {
        sendJson(res, 429, { ok: false, waitLeftMs: waitLeftMs() });
        return false;
    }
    if (!verifyStoredPin(pin || '')) {
        wrongTries++;
        var wait = calcWaitMs(wrongTries);
        if (wait > 0) waitUntil = Date.now() + wait;
        sendJson(res, 200, { ok: false, locked: isLocked(), waitLeftMs: waitLeftMs() });
        return false;
    }
    wrongTries = 0;
    waitUntil = 0;
    return true;
}

function buildAppsPayload() {
    var out = [
        {
            id: LIVE_TV_ID,
            name: (config.lang === 'de') ? 'Live-TV' : 'Live TV',
            restId: '',
            locked: isLiveTvLocked(),
            isLiveTv: true,
            isHdmi: false
        },
        {
            id: HDMI_ID,
            name: (config.lang === 'de') ? 'HDMI-Eingänge' : 'HDMI Inputs',
            restId: '',
            locked: isHdmiLocked(),
            isLiveTv: false,
            isHdmi: true
        }
    ];
    for (var i = 0; i < userApps.length; i++) {
        var a = userApps[i];
        out.push({
            id: a.id,
            name: a.name,
            restId: a.restId,
            locked: isAppLocked(a.id),
            isLiveTv: false,
            isHdmi: false
        });
    }
    return out;
}

var server = http.createServer(function (req, res) {
    if (req.method === 'OPTIONS') {
        res.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type'
        });
        res.end();
        return;
    }

    // Strict loopback enforcement (defense-in-depth alongside 127.0.0.1 bind)
    if (!isLoopback(req)) {
        sendJson(res, 403, { ok: false, error: 'loopback only' });
        return;
    }

    var parsed = url.parse(req.url, true);
    var pathname = (parsed.pathname || '').replace(/^\/+/, '');

    if (req.method === 'POST' && pathname === 'open123') {
        openNative123Osd(function (ok, info) {
            sendJson(res, 200, { ok: ok, info: info });
        });
        return;
    }

    if (req.method === 'POST' && pathname === 'source') {
        readBody(req, function (body) {
            tvSource = {
                type: (body && body.type) ? String(body.type).toUpperCase() : '',
                number: (body && typeof body.number === 'number') ? body.number : (parseInt(body && body.number, 10) || 0),
                signal: (body && typeof body.signal === 'boolean') ? body.signal : null,
                updatedAt: Date.now()
            };
            sendJson(res, 200, { ok: true, activeInput: detectActiveInput() });
        });
        return;
    }

    if (req.method === 'GET' && pathname === 'status') {
        sendJson(res, 200, {
            ok: true,
            version: VERSION,
            lang: config.lang,
            hasPin: hasPin(),
            locked: isLocked(),
            sessionMode: sessionMode,
            lockAllTv: config.lockAllTv,
            lockLiveTv: config.lockLiveTv,
            lockHdmi: config.lockHdmi,
            lockOnWake: config.lockOnWake,
            lockedAppCount: countLockedApps(),
            allowedApp: allowedApp,
            blockedApp: blockedApp,
            blockedSource: blockedSource,
            unlockedInput: unlockedInput,
            tvSource: isFreshSource() ? { type: tvSource.type, number: tvSource.number, signal: tvSource.signal } : null,
            canCancelBlock: !!(blockedApp && !shouldLockActiveInput()),
            waitLeftMs: waitLeftMs()
        });
        return;
    }

    if (req.method === 'GET' && pathname === 'apps') {
        discoverUserApps(function () {
            sendJson(res, 200, {
                ok: true,
                lockAllTv: config.lockAllTv,
                apps: buildAppsPayload()
            });
        }, false);
        return;
    }

    if (req.method === 'GET' && pathname === 'away') {
        if (isLocked()) {
            if (awayTimer) clearTimeout(awayTimer);
            awayTimer = setTimeout(function () {
                awayTimer = null;
                guardStep();
            }, 150);
        }
        sendJson(res, 200, { ok: true, locked: isLocked() });
        return;
    }

    if (req.method === 'POST' && pathname === 'setup') {
        readBody(req, function (body) {
            if (!validPin(body.newPin)) {
                return sendJson(res, 400, { ok: false, errorCode: 'invalid_pin' });
            }
            if (hasPin()) {
                if (waitLeftMs() > 0) {
                    return sendJson(res, 429, { ok: false, waitLeftMs: waitLeftMs() });
                }
                if (!verifyStoredPin(body.currentPin || '')) {
                    wrongTries++;
                    var w = calcWaitMs(wrongTries);
                    if (w > 0) waitUntil = Date.now() + w;
                    return sendJson(res, 403, { ok: false, waitLeftMs: waitLeftMs(), errorCode: 'wrong_current_pin' });
                }
            }
            wrongTries = 0;
            waitUntil = 0;
            config.salt = newSalt();
            config.hash = hashPinFast(body.newPin, config.salt);
            config.kdf = 'pbkdf2';
            saveConfig();
            if (sessionMode !== 'parent-free') {
                sessionMode = 'watch';
            }
            clearActiveBlock();
            syncTimers();
            sendJson(res, 200, { ok: true, hasPin: true, locked: false, sessionMode: sessionMode });
        });
        return;
    }

    if (req.method === 'POST' && pathname === 'verify') {
        readBody(req, function (body) {
            if (!hasPin()) {
                return sendJson(res, 200, { ok: true, locked: false });
            }
            if (!checkPinOrDelay(body.pin, res)) return;
            sendJson(res, 200, { ok: true, locked: isLocked(), sessionMode: sessionMode, blockedApp: blockedApp });
        });
        return;
    }

    if (req.method === 'POST' && pathname === 'allow-app') {
        readBody(req, function (body) {
            if (hasPin() && !checkPinOrDelay(body.pin, res)) return;
            var appId = body && body.appId ? String(body.appId) : '';
            var meta = findAppMeta(appId);
            if (!meta || !meta.id || meta.id === LIVE_TV_ID || meta.id === HDMI_ID) {
                return sendJson(res, 400, { ok: false, errorCode: 'invalid_app' });
            }
            if (awayTimer) {
                clearTimeout(awayTimer);
                awayTimer = null;
            }
            sessionMode = 'single-app';
            unlockedInput = null;
            if (config.lastLiveTvUnlockAt) {
                config.lastLiveTvUnlockAt = 0;
                saveConfig();
            }
            allowedApp = { id: meta.id, name: meta.name, restId: meta.restId || '' };
            blockedApp = null;
            blockedSource = null;
            pendingTwoStage = null;
            seenAllowedVisible = false;
            awayMisses = 0;
            allowGraceUntil = Date.now() + STARTUP_GRACE_MS;
            allowMinHoldUntil = Date.now() + (GUARD_TICK_MS < 500 ? 0 : 3500);
            allowTwoStageUntil = isTwoStageApp(meta) ? (Date.now() + 18000) : 0;
            syncTimers();
            var toLaunch = allowedApp;
            setTimeout(function () {
                launchTargetApp(toLaunch);
            }, 180);
            sendJson(res, 200, { ok: true, sessionMode: sessionMode, allowedApp: allowedApp });
        });
        return;
    }

    if (req.method === 'POST' && pathname === 'unlock-livetv') {
        readBody(req, function (body) {
            if (hasPin() && !checkPinOrDelay(body.pin, res)) return;
            if (awayTimer) {
                clearTimeout(awayTimer);
                awayTimer = null;
            }
            if (blockedSource === 'hdmi') {
                unlockedInput = 'hdmi';
            } else if (blockedSource === 'tv') {
                unlockedInput = 'tv';
                config.lastLiveTvUnlockAt = Date.now();
                saveConfig();
            } else {
                // Generic wake/manual lock ('any' or null): bind to whichever concrete input (TV or HDMI) is revealed next
                unlockedInput = 'pending';
                tvSource.updatedAt = 0;
                config.lastLiveTvUnlockAt = Date.now();
                saveConfig();
            }
            sessionMode = 'watch';
            clearActiveBlock();
            syncTimers();
            setTimeout(function () {
                if (typeof tizen !== 'undefined' && tizen.application) {
                    try {
                        tizen.application.launch('org.tizen.tv-viewer', function () {}, function () {});
                    } catch (e) {}
                }
            }, 160);
            sendJson(res, 200, { ok: true, locked: false, sessionMode: sessionMode });
        });
        return;
    }

    if (req.method === 'POST' && pathname === 'parent-mode') {
        readBody(req, function (body) {
            if (hasPin() && !checkPinOrDelay(body.pin, res)) return;
            var enable = !(body && body.enable === false);
            if (awayTimer) {
                clearTimeout(awayTimer);
                awayTimer = null;
            }
            clearActiveBlock();
            if (enable) {
                sessionMode = 'parent-free';
                unlockedInput = null;
            } else {
                sessionMode = 'watch';
                unlockedInput = 'pending';
                tvSource.updatedAt = 0;
            }
            syncTimers();
            sendJson(res, 200, { ok: true, locked: false, sessionMode: sessionMode });
        });
        return;
    }

    if (req.method === 'POST' && pathname === 'cancel-app-lock') {
        if (!blockedApp || shouldLockActiveInput()) {
            return sendJson(res, 403, { ok: false, errorCode: 'cancel_denied' });
        }
        if (awayTimer) {
            clearTimeout(awayTimer);
            awayTimer = null;
        }
        sessionMode = 'watch';
        allowedApp = null;
        blockedApp = null;
        blockedSource = null;
        pendingTwoStage = null;
        syncTimers();
        sendJson(res, 200, { ok: true, sessionMode: sessionMode });
        return;
    }

    if (req.method === 'POST' && pathname === 'lock') {
        if (!hasPin()) {
            return sendJson(res, 400, { ok: false, errorCode: 'no_pin' });
        }
        enterLockedState(null);
        sendJson(res, 200, { ok: true, locked: true, sessionMode: sessionMode });
        return;
    }

    if (req.method === 'POST' && pathname === 'app-rule') {
        readBody(req, function (body) {
            if (hasPin() && !verifyStoredPin(body.pin || '')) {
                return sendJson(res, 403, { ok: false, errorCode: 'pin_required' });
            }
            var appId = body && body.appId ? String(body.appId) : '';
            var shouldLock = !!(body && body.locked);
            if (!appId) return sendJson(res, 400, { ok: false, errorCode: 'missing_appid' });

            if (config.lockAllTv && !shouldLock) {
                config.lockAllTv = false;
                config.lockLiveTv = true;
                config.lockHdmi = true;
                for (var i = 0; i < userApps.length; i++) {
                    config.lockedApps[userApps[i].id] = true;
                }
            }

            var curSrc = (body && body.sourceType) ? String(body.sourceType).toUpperCase() : tvSource.type;
            if (appId === LIVE_TV_ID) {
                config.lockLiveTv = shouldLock;
                if (shouldLock && !unlockedInput && curSrc !== 'HDMI') {
                    unlockedInput = 'tv';
                }
            } else if (appId === HDMI_ID) {
                config.lockHdmi = shouldLock;
                if (shouldLock && !unlockedInput && curSrc === 'HDMI') {
                    unlockedInput = 'hdmi';
                }
            } else if (shouldLock) {
                config.lockedApps[appId] = true;
            } else {
                delete config.lockedApps[appId];
            }
            saveConfig();
            if (sessionMode !== 'parent-free' && sessionMode !== 'locked') {
                sessionMode = 'watch';
            }
            syncTimers();
            sendJson(res, 200, {
                ok: true,
                appId: appId,
                locked: isAppLocked(appId),
                lockAllTv: config.lockAllTv,
                lockLiveTv: config.lockLiveTv,
                lockHdmi: config.lockHdmi,
                lockedAppCount: countLockedApps()
            });
        });
        return;
    }

    if (req.method === 'POST' && pathname === 'settings') {
        readBody(req, function (body) {
            if (hasPin() && !verifyStoredPin(body.pin || '')) {
                return sendJson(res, 403, { ok: false, errorCode: 'pin_required' });
            }
            if (typeof body.lockOnWake === 'boolean') config.lockOnWake = body.lockOnWake;
            if (body.lang === 'en' || body.lang === 'de') config.lang = body.lang;
            if (typeof body.lockAllTv === 'boolean') {
                config.lockAllTv = body.lockAllTv;
                if (config.lockAllTv) {
                    var curSrcAll = (body && body.sourceType) ? String(body.sourceType).toUpperCase() : tvSource.type;
                    unlockedInput = (curSrcAll === 'HDMI') ? 'hdmi' : ((curSrcAll === 'TV') ? 'tv' : 'pending');
                    if (unlockedInput === 'pending') tvSource.updatedAt = 0;
                    if (sessionMode === 'parent-free') sessionMode = 'watch';
                } else {
                    config.lockLiveTv = false;
                    config.lockHdmi = false;
                    config.lockedApps = {};
                    if (sessionMode !== 'parent-free') {
                        sessionMode = 'watch';
                        clearActiveBlock();
                    }
                }
            }
            saveConfig();
            syncTimers();
            sendJson(res, 200, {
                ok: true,
                lang: config.lang,
                lockAllTv: config.lockAllTv,
                lockLiveTv: config.lockLiveTv,
                lockHdmi: config.lockHdmi,
                lockOnWake: config.lockOnWake,
                lockedAppCount: countLockedApps(),
                sessionMode: sessionMode
            });
        });
        return;
    }

    sendJson(res, 404, { ok: false, error: 'not found' });
});

server.on('error', function () {});

var started = false;
function ensureStarted() {
    if (started) return;
    started = true;
    // Production hardened: strictly loopback-only (zero network ports exposed on LAN/Wi-Fi!)
    try { server.listen(PORT, '127.0.0.1'); } catch (e) {}
    initGuardMessagePort();
    attachPowerListener();
    syncTimers();
    setTimeout(function () {
        try { discoverUserApps(); } catch (e1) {}
    }, 300);
    if (isLocked()) {
        setTimeout(guardStep, 400);
    }
}

module.exports = {
    onStart: function () {
        ensureStarted();
    },
    onRequest: function () {
        ensureStarted();
        try {
            var reqCtrl = tizen.application.getCurrentApplication().getRequestedAppControl();
            if (reqCtrl && reqCtrl.appControl && reqCtrl.appControl.data) {
                var data = reqCtrl.appControl.data;
                for (var i = 0; i < data.length; i++) {
                    if (data[i].key === 'cmd' && data[i].value && data[i].value[0] === 'lock' && hasPin()) {
                        enterLockedState(null);
                    }
                }
            }
        } catch (e) {}
    },
    onExit: function () {},
    onStop: function () {}
};
