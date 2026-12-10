/* Interactive PC Browser Preview for TV-Lock (NOT packed into TV-Lock.wgt).
 * Starts the real TV-Lock service + a local demo TV (:18001) + static web server on http://127.0.0.1:8180/
 * Control TV-Lock right in your PC browser with keyboard:
 *   0-9            = PIN digits
 *   Arrow Up/Down  = Navigate menus
 *   Enter          = OK / Toggle FREI <-> GESPERRT
 *   Backspace/Esc  = Return / Delete digit
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const { exec } = require('child_process');

const SRC_DIR = __dirname;
const MOCK_8001_PORT = 18001;
const WEB_PORT = 8180;
const STATE_DIR = path.join(os.tmpdir(), 'tvlock-pc-preview');
fs.mkdirSync(STATE_DIR, { recursive: true });

const DEMO_APPS = [
    { id: 'TVPinLock0.Lock', restId: 'TVPinLock0.Lock', name: 'TV-Lock', show: true, running: true, visible: true },
    { id: 'xvvl3S1TT1.TizenTubeStandalone', restId: 'xvvl3S1TT1.TizenTubeStandalone', name: 'TizenTube', show: true, running: false, visible: false },
    { id: 'org.tizen.netflix-app', restId: '3201907018807', name: 'Netflix', show: true, running: false, visible: false },
    { id: 'MCmYXNxgcu.DisneyPlus', restId: '3201901017640', name: 'Disney+', show: true, running: false, visible: false },
    { id: 'org.tizen.primevideo', restId: '3201910019365', name: 'Prime Video', show: true, running: false, visible: false },
    { id: '9Ur5IzDKqV.TizenYouTube', restId: '111299001912', name: 'YouTube', show: true, running: false, visible: false },
    { id: 'KbRHmu0vrC.TVNOWPREMIUM', restId: 'KbRHmu0vrC.TVNOWPREMIUM', name: 'RTL+', show: true, running: false, visible: false },
    { id: 'IpIKeB3u2B.HDPlusConnect', restId: 'IpIKeB3u2B.HDPlusConnect', name: 'HD+', show: true, running: false, visible: false },
    { id: 'SrAoJxGQUf.ARD', restId: 'SrAoJxGQUf.ARD', name: 'ARD Mediathek', show: true, running: false, visible: false },
    { id: 'yPSlpvfeTf.ZDFmediathek', restId: 'yPSlpvfeTf.ZDFmediathek', name: 'ZDF', show: true, running: false, visible: false },
    { id: 'A2STVStore.Store', restId: 'A2STVStore.Store', name: 'Apps2Samsung TV-Store', show: true, running: false, visible: false }
];

global.tizen = {
    ApplicationControl: function (op, u, m, c, d) { this.operation = op; this.data = d || []; },
    ApplicationControlData: function (k, v) { this.key = k; this.value = v; },
    application: {
        getAppsInfo: (ok) => setTimeout(() => ok(DEMO_APPS.map(a => ({ id: a.id, name: a.name, show: a.show }))), 5),
        launch: (id, ok) => { console.log('[Preview] App launch:', id); if (ok) setTimeout(ok, 5); },
        launchAppControl: (ctrl, id, ok) => { if (ok) setTimeout(ok, 5); }
    }
};

const mock8001 = http.createServer((req, res) => {
    if (req.url === '/api/v2/') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end('{"device":{"PowerState":"on"}}');
    }
    const m = req.url.match(/^\/api\/v2\/applications\/([^/?]+)/);
    if (m) {
        const app = DEMO_APPS.find(a => a.restId === decodeURIComponent(m[1]));
        if (!app) { res.writeHead(404); return res.end('{"status":404}'); }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ id: app.restId, name: app.name, running: app.running, visible: app.visible }));
    }
    res.writeHead(404);
    res.end();
});

const webSrv = http.createServer((req, res) => {
    const rel = req.url === '/' ? '/index.html' : req.url.split('?')[0];
    const fp = path.join(SRC_DIR, rel);
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404);
        return res.end('Not found');
    }
    const ext = path.extname(fp);
    const ct = ext === '.html' ? 'text/html; charset=utf-8'
        : (ext === '.css' ? 'text/css; charset=utf-8'
            : (ext === '.js' ? 'application/javascript; charset=utf-8' : 'application/octet-stream'));
    res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'no-store' });
    res.end(fs.readFileSync(fp));
});

mock8001.listen(MOCK_8001_PORT, '127.0.0.1', () => {
    process.env.TVLOCK_MOCK_8001_PORT = String(MOCK_8001_PORT);
    process.env.TVLOCK_PORT = '8145';
    process.env.TVLOCK_STATE_DIR = STATE_DIR;

    const svc = require(path.join(SRC_DIR, 'service/index.js'));
    svc.onStart();

    webSrv.listen(WEB_PORT, '127.0.0.1', () => {
        const url = `http://127.0.0.1:${WEB_PORT}/`;
        console.log('=======================================================');
        console.log(' TV-Lock PC-Vorschau laeuft unter: ' + url);
        console.log('-------------------------------------------------------');
        console.log(' Steuerung im Browser:');
        console.log('   0-9              = 4-stellige PIN eingeben');
        console.log('   Pfeil Hoch/Runter = Menue navigieren');
        console.log('   Enter            = OK (Auswaehlen / FREI <-> GESPERRT)');
        console.log('   Esc / Backspace  = Zurueck / Ziffer loeschen');
        console.log('-------------------------------------------------------');
        console.log(' Zum Beenden dieses Fenster einfach schliessen (Strg+C)');
        console.log('=======================================================');

        if (process.argv.indexOf('--no-open') === -1) {
            exec(`start "" "${url}"`);
        }
    });
});
