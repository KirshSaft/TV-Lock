/* TV-Lock UI v1.5.0 for Samsung Tizen (ES5).
 * Production release:
 * - Bilingual UI: English (default) & German ('en' | 'de'), switchable live in Settings.
 * - All apps, Live TV & HDMI start FREE by default until locked in TV-Lock Settings.
 * - Separate Live TV vs HDMI locking + Samsung Apps Store (org.volt.apps) false-lock prevention
 *   via hidden tizen.tvwindow.getSource() reporting.
 * - Direct single-app / Live TV / HDMI unlock with automatic Samsung 123 / Farb-Pad OSD open & close.
 * - Smooth background hide() + tv-viewer launch (zero Smart Hub bar pop-up, instant resume).
 */
(function () {
    'use strict';

    var SERVICE_URL = 'http://127.0.0.1:8145';
    var GUARD_SERVICE_ID = 'TVPinLock0.Guard';
    var APP_ID = 'TVPinLock0.Lock';
    var VISIBLE_APP_ROWS = 5;

    var I18N = {
        en: {
            badgeLocked: 'TV Locked',
            badgePin: 'PIN Entry',
            badgeParentActive: 'Parent Mode active',
            badgeAllLocked: 'All Apps locked',
            badgeAllFree: 'All free',
            badgeAppSelect: 'App Selection',
            valOn: 'ON',
            valOff: 'OFF',
            valActive: 'ACTIVE',
            valFree: 'FREE',
            valLocked: 'LOCKED',
            valAll: 'All',
            valAllFree: 'All free',
            valLockNow: 'Lock',
            valLockedCount: '{n} locked',
            valLangName: 'English',

            menuTitle: 'TV-Lock Settings',
            menuSub: 'D-Pad Up/Down & OK · Back to close',
            menuFooter: 'All unlocked apps open without a PIN. Press Back to close this menu.',
            menuScroll: 'Item {i} of {n}',

            mAppsLabel: 'Lock Individual Apps',
            mAppsDesc: 'Choose which apps require a PIN.',
            mParentLabel: 'Parent Mode',
            mParentDesc: 'Temporarily pauses all locks until next power off.',
            mWakeLabel: 'Re-lock After Standby',
            mWakeDesc: 'Automatically re-arms your locks after every standby.',
            mLockNowLabel: 'Lock TV Immediately',
            mLockNowDesc: 'Activates the fullscreen lock screen right away.',
            mPinLabel: 'Change 4-Digit PIN',
            mPinDesc: 'Set a new lock code for TV-Lock.',
            mLangLabel: 'Language',
            mLangDesc: 'Switch interface language between English and German.',

            appsTitle: 'Lock Individual Apps',
            appsSub: 'OK switches between "FREE" (no PIN) and "LOCKED" (PIN on every launch)',
            appsFooter: 'D-Pad Up/Down · OK to toggle · Back for main menu.',
            appsLoading: 'Loading installed apps…',
            appsWait: 'One moment please',
            appsScroll: 'Entry {i} of {n}',
            allAppsLabel: 'Lock All Apps',
            allAppsDescOn: 'All apps, Live TV and HDMI are locked by PIN at once',
            allAppsDescOff: 'Locks all apps, Live TV and HDMI by PIN at once',
            liveTvLockedDesc: 'Live TV tuner requires PIN on startup & standby',
            liveTvFreeDesc: 'Live TV tuner usable without PIN',
            hdmiLockedDesc: 'HDMI inputs require PIN when selected',
            hdmiFreeDesc: 'HDMI inputs usable without PIN',
            appLockedDesc: 'Asks for the 4-digit PIN every time it opens',
            appFreeDesc: 'Can be opened without PIN',

            setupWelcomeTitle: 'Welcome to TV-Lock',
            setupWelcomeSub: 'Set your 4-digit parental PIN now',
            setupConfirmTitle: 'Confirm PIN',
            setupConfirmSub: 'Enter the same 4-digit PIN once more',
            setupNewTitle: 'Set New PIN',
            setupMismatchSub: 'Entries did not match – please choose again',
            setupSavingSub: 'Saving PIN…',
            setupErrorSub: 'Error saving PIN',
            setupChooseNewSub: 'Choose your new 4-digit PIN',
            changeCurTitle: 'Confirm Current PIN',
            changeCurSub: 'First enter your existing PIN',
            changeCurWrong: 'Current PIN is wrong',

            verifyMenuTitle: 'TV-Lock Settings',
            verifyMenuSub: 'Enter parental PIN to open settings',
            tvLockedTitle: 'TV Locked',
            liveTvLockedTitle: 'Live TV Locked',
            hdmiLockedTitle: 'HDMI Locked',
            appLockedTitle: '{app} Locked',
            enterPinSub: 'Please enter 4-digit PIN',
            wrongPinSub: 'Wrong PIN – please try again',
            waitCooldownSub: 'Too many attempts – please wait {s} sec.',
            unlockedSub: 'Unlocked!',
            appUnlockedSub: '{app} unlocked!',
            serviceStartingSub: 'Background service starting – please wait…',
            hint123: 'Press OK (or 123 button) to open Samsung\'s 123 number bar.',
            hint123Cancel: 'OK / 123 button for digits · Back to cancel.'
        },
        de: {
            badgeLocked: 'TV Gesperrt',
            badgePin: 'PIN-Abfrage',
            badgeParentActive: 'Eltern-Modus aktiv',
            badgeAllLocked: 'Alle Apps gesperrt',
            badgeAllFree: 'Alles frei',
            badgeAppSelect: 'App-Auswahl',
            valOn: 'EIN',
            valOff: 'AUS',
            valActive: 'AKTIV',
            valFree: 'FREI',
            valLocked: 'GESPERRT',
            valAll: 'Alle',
            valAllFree: 'Alle frei',
            valLockNow: 'Sperren',
            valLockedCount: '{n} gesperrt',
            valLangName: 'Deutsch',

            menuTitle: 'TV-Lock Einstellungen',
            menuSub: 'Steuerkreuz Oben/Unten & OK · Zurück zum Schließen',
            menuFooter: 'Alle nicht gesperrten Apps öffnen ohne PIN. Zurück schließt dieses Menü.',
            menuScroll: 'Punkt {i} von {n}',

            mAppsLabel: 'Einzelne Apps sperren',
            mAppsDesc: 'Wähle gezielt aus, welche Apps einen PIN brauchen.',
            mParentLabel: 'Eltern-Modus',
            mParentDesc: 'Pausiert alle Sperren vorübergehend bis zum nächsten Ausschalten.',
            mWakeLabel: 'Nach Standby wieder sperren',
            mWakeDesc: 'Aktiviert deine Sperren nach jedem Aus-/Einschalten automatisch.',
            mLockNowLabel: 'Fernseher jetzt sofort sperren',
            mLockNowDesc: 'Aktiviert sofort den Vollbild-Sperrbildschirm.',
            mPinLabel: '4-stellige PIN ändern',
            mPinDesc: 'Neuen Sperrcode für TV-Lock festlegen.',
            mLangLabel: 'Sprache',
            mLangDesc: 'Wechselt die Oberfläche zwischen Englisch und Deutsch.',

            appsTitle: 'Einzelne Apps sperren',
            appsSub: 'OK wechselt zwischen „FREI“ (ohne PIN) und „GESPERRT“ (PIN bei jedem Start)',
            appsFooter: 'Steuerkreuz Oben/Unten · OK umschalten · Zurück für Hauptmenü.',
            appsLoading: 'Lade installierte Apps…',
            appsWait: 'Einen Moment bitte',
            appsScroll: 'Eintrag {i} von {n}',
            allAppsLabel: 'Alle Apps sperren',
            allAppsDescOn: 'Alle Apps, Live-TV und HDMI sind gleichzeitig per PIN gesperrt',
            allAppsDescOff: 'Sperrt alle Apps, Live-TV und HDMI gleichzeitig per PIN',
            liveTvLockedDesc: 'Live-TV (Tuner) verlangt beim Start & Standby die PIN',
            liveTvFreeDesc: 'Live-TV (Tuner) ohne PIN nutzbar',
            hdmiLockedDesc: 'HDMI-Eingänge verlangen bei Auswahl die PIN',
            hdmiFreeDesc: 'HDMI-Eingänge ohne PIN nutzbar',
            appLockedDesc: 'Fragt bei jedem Öffnen nach der 4-stelligen PIN',
            appFreeDesc: 'Ohne PIN öffenbar',

            setupWelcomeTitle: 'Willkommen bei TV-Lock',
            setupWelcomeSub: 'Lege jetzt deine 4-stellige Eltern-PIN fest',
            setupConfirmTitle: 'PIN bestätigen',
            setupConfirmSub: 'Bitte dieselbe 4-stellige PIN noch einmal eingeben',
            setupNewTitle: 'Neue PIN festlegen',
            setupMismatchSub: 'Die Eingaben stimmten nicht überein – bitte neu wählen',
            setupSavingSub: 'Speichere PIN…',
            setupErrorSub: 'Fehler beim Speichern',
            setupChooseNewSub: 'Wähle deine neue 4-stellige PIN',
            changeCurTitle: 'Aktuelle PIN bestätigen',
            changeCurSub: 'Gib zuerst deine bisherige PIN ein',
            changeCurWrong: 'Aktuelle PIN ist falsch',

            verifyMenuTitle: 'TV-Lock Einstellungen',
            verifyMenuSub: 'Bitte Eltern-PIN eingeben, um Einstellungen zu öffnen',
            tvLockedTitle: 'Fernseher gesperrt',
            liveTvLockedTitle: 'Live-TV gesperrt',
            hdmiLockedTitle: 'HDMI gesperrt',
            appLockedTitle: '{app} gesperrt',
            enterPinSub: 'Bitte 4-stellige PIN eingeben',
            wrongPinSub: 'Falsche PIN – bitte erneut versuchen',
            waitCooldownSub: 'Zu viele Fehlversuche – bitte {s} Sek. warten',
            unlockedSub: 'Entsperrt!',
            appUnlockedSub: '{app} entsperrt!',
            serviceStartingSub: 'Hintergrunddienst startet – bitte kurz warten…',
            hint123: 'Drücke OK (oder die 123-Taste), um Samsungs 123-Zahlenleiste einzublenden.',
            hint123Cancel: 'OK / 123-Taste für Ziffern · Zurück zum Abbrechen.'
        }
    };

    var state = {
        lang: 'en',
        mode: 'loading', // 'unlock' | 'verify-menu' | 'setup-new' | 'setup-confirm' | 'change-cur' | 'app-rules' | 'menu'
        locked: false,
        hasPin: false,
        lockAllTv: false,
        lockLiveTv: false,
        lockHdmi: false,
        lockOnWake: true,
        lockedAppCount: 0,
        sessionMode: 'watch',
        blockedApp: null,
        blockedSource: null,
        canCancelBlock: false,
        exitingToApp: false,
        apps: [],
        pin: '',
        tempPin: '',
        curPinForChange: '',
        sessionPin: '',
        menuIdx: 0,
        appIdx: 0,
        menuEnteredAt: 0,
        wasHidden: false,
        osdMayBeOpen: false,
        busy: false,
        waitTimer: null,
        mutedByLock: false
    };

    function tr(key, vars) {
        var dict = I18N[state.lang] || I18N.en;
        var s = dict[key] || I18N.en[key] || key;
        if (vars) {
            for (var k in vars) {
                s = s.replace('{' + k + '}', String(vars[k]));
            }
        }
        return s;
    }

    var elScreen = document.querySelector('.screen');
    var elClock = document.getElementById('clock');
    var elStatusBadge = document.getElementById('status-badge');
    var elTitle = document.getElementById('title');
    var elSubtitle = document.getElementById('subtitle');
    var elPinSection = document.getElementById('pin-section');
    var elMenuSection = document.getElementById('menu-section');
    var elHintFooter = document.getElementById('hint-footer');
    var pinBoxes = [
        document.getElementById('box-0'),
        document.getElementById('box-1'),
        document.getElementById('box-2'),
        document.getElementById('box-3')
    ];

    function escHtml(s) {
        return String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // ---- Clock (updates once every 15s only while visible) ------------------------------------
    function updateClock() {
        if (document.hidden) return;
        var d = new Date();
        var hh = d.getHours();
        var mm = d.getMinutes();
        elClock.textContent = (hh < 10 ? '0' + hh : hh) + ':' + (mm < 10 ? '0' + mm : mm);
    }
    updateClock();
    setInterval(updateClock, 15000);

    // ---- Tizen helpers ------------------------------------------------------------------------
    function startGuardService(cb) {
        if (typeof tizen === 'undefined' || !tizen.application) {
            if (cb) cb();
            return;
        }
        try {
            var ctrl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/service');
            tizen.application.launchAppControl(ctrl, GUARD_SERVICE_ID, function () {
                if (cb) cb();
            }, function () {
                if (cb) cb();
            });
        } catch (e) {
            if (cb) cb();
        }
    }

    function setTvMute(mute) {
        if (typeof tizen === 'undefined' || !tizen.tvaudiocontrol) return;
        try {
            if (mute) {
                if (!tizen.tvaudiocontrol.isMute()) {
                    state.mutedByLock = true;
                    tizen.tvaudiocontrol.setMute(true);
                }
            } else if (state.mutedByLock) {
                state.mutedByLock = false;
                tizen.tvaudiocontrol.setMute(false);
            }
        } catch (e) {}
    }

    function registerRemoteKeys() {
        if (typeof tizen === 'undefined' || !tizen.tvinputdevice) return;
        var wanted = [
            '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
            'ChannelUp', 'ChannelDown', 'ChannelList', 'Guide', 'Source', 'Exit',
            'VolumeUp', 'VolumeDown', 'VolumeMute'
        ];
        for (var i = 0; i < wanted.length; i++) {
            try { tizen.tvinputdevice.registerKey(wanted[i]); } catch (e) {}
        }
    }

    function hideApp() {
        setTvMute(false);
        state.mode = 'loading';
        state.pin = '';
        state.sessionPin = '';
        if (typeof tizen !== 'undefined' && tizen.application) {
            try {
                var cur = tizen.application.getCurrentApplication();
                if (cur && typeof cur.hide === 'function') {
                    cur.hide();
                    return;
                }
                if (cur && typeof cur.exit === 'function') {
                    cur.exit();
                    return;
                }
            } catch (e) {}
        }
        window.close();
    }

    function exitAfterAppRestore() {
        state.exitingToApp = true;
        setTimeout(function () {
            if (state.exitingToApp) {
                state.exitingToApp = false;
                hideApp();
            }
        }, 700);
    }

    // ---- Service HTTP client ------------------------------------------------------------------
    function api(method, path, body, cb, customTimeout) {
        var xhr = new XMLHttpRequest();
        xhr.open(method, SERVICE_URL + path, true);
        xhr.timeout = customTimeout || 10000;
        if (body) xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onload = function () {
            var data = null;
            try { data = JSON.parse(xhr.responseText); } catch (e) {}
            cb(null, data, xhr.status);
        };
        xhr.onerror = function () { cb(new Error('network')); };
        xhr.ontimeout = function () { cb(new Error('timeout')); };
        xhr.send(body ? JSON.stringify(body) : null);
    }

    // ---- Native Samsung 123 / Farb-Pad OSD ----------------------------------------------------
    function triggerNative123Osd(cb) {
        if (typeof tizen !== 'undefined' && tizen.application) {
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
                    if (cb) cb(true);
                }, function () {
                    api('POST', '/open123', {}, function () { if (cb) cb(false); }, 3000);
                });
                return;
            } catch (e) {}
        }
        api('POST', '/open123', {}, function () { if (cb) cb(false); }, 3000);
    }

    function openSamsung123Bar() {
        var isPinScreen = (state.mode === 'unlock' || state.mode === 'verify-menu'
            || state.mode === 'setup-new' || state.mode === 'setup-confirm' || state.mode === 'change-cur');
        if (document.hidden || !isPinScreen || state.waitTimer) return;
        state.osdMayBeOpen = true;
        triggerNative123Osd();
    }

    function closeSamsung123Bar(cb) {
        if (!state.osdMayBeOpen) {
            if (cb) cb();
            return;
        }
        state.osdMayBeOpen = false;
        var done = false;
        function fin() {
            if (done) return;
            done = true;
            if (cb) cb();
        }
        var guard = setTimeout(fin, 700);
        triggerNative123Osd(function () {
            clearTimeout(guard);
            setTimeout(fin, 120);
        });
    }

    // ---- UI Helpers ---------------------------------------------------------------------------
    function setScreenView(isMenu) {
        if (elScreen) {
            elScreen.className = isMenu ? 'screen menu-view' : 'screen';
        }
    }

    function setSubtitle(text, cls) {
        elSubtitle.textContent = text || '';
        elSubtitle.className = 'subtitle' + (cls ? ' ' + cls : '');
    }

    function renderDots(isError) {
        for (var i = 0; i < 4; i++) {
            var cls = 'pin-box';
            if (isError) cls += ' error';
            else if (i < state.pin.length) cls += ' filled';
            else if (i === state.pin.length) cls += ' active';
            pinBoxes[i].className = cls;
        }
    }

    function loadApps(cb) {
        api('GET', '/apps', null, function (err, res) {
            if (!err && res && res.ok && res.apps) {
                state.apps = res.apps;
                if (typeof res.lockAllTv === 'boolean') state.lockAllTv = res.lockAllTv;
            }
            if (cb) cb();
        });
    }

    // ---- Screen: Scrollable App & Live-TV Lock List ('app-rules') -----------------------------
    function getAppRuleRows() {
        var rows = [{
            id: '__ALL_APPS__',
            name: tr('allAppsLabel'),
            desc: state.lockAllTv ? tr('allAppsDescOn') : tr('allAppsDescOff'),
            locked: !!state.lockAllTv,
            isAllToggle: true
        }];
        for (var i = 0; i < state.apps.length; i++) {
            rows.push(state.apps[i]);
        }
        return rows;
    }

    function openAppRules() {
        state.mode = 'app-rules';
        state.appIdx = 0;
        renderAppList();
        loadApps(function () {
            if (state.mode === 'app-rules') renderAppList();
        });
    }

    function getScrollRange(idx, len) {
        var start = 0;
        if (len > VISIBLE_APP_ROWS) {
            start = idx - Math.floor(VISIBLE_APP_ROWS / 2);
            if (start < 0) start = 0;
            if (start + VISIBLE_APP_ROWS > len) {
                start = len - VISIBLE_APP_ROWS;
            }
        }
        return { start: start, end: Math.min(len, start + VISIBLE_APP_ROWS) };
    }

    function handleAuthExpired(status) {
        if (status === 403 && state.hasPin) {
            state.sessionPin = '';
            enterPinMode('verify-menu', tr('verifyMenuTitle'), tr('verifyMenuSub'), true);
            return true;
        }
        return false;
    }

    function renderAppList() {
        setScreenView(true);
        elPinSection.className = 'pin-wrap hidden';
        elMenuSection.className = 'menu-list';

        elTitle.textContent = tr('appsTitle');
        setSubtitle(tr('appsSub'), '');
        elStatusBadge.textContent = state.lockAllTv ? tr('badgeAllLocked') : tr('badgeAppSelect');
        elHintFooter.textContent = tr('appsFooter');

        var rows = getAppRuleRows();
        if (rows.length <= 1 && (!state.apps || state.apps.length === 0)) {
            elMenuSection.innerHTML = '<div class="menu-item compact focused"><div class="menu-left">'
                + '<div class="menu-label">' + escHtml(tr('appsLoading')) + '</div>'
                + '<div class="menu-desc">' + escHtml(tr('appsWait')) + '</div>'
                + '</div><div class="menu-val">…</div></div>';
            return;
        }

        if (state.appIdx >= rows.length) state.appIdx = rows.length - 1;
        if (state.appIdx < 0) state.appIdx = 0;

        var rng = getScrollRange(state.appIdx, rows.length);
        var start = rng.start;
        var end = rng.end;

        var html = '';
        for (var i = start; i < end; i++) {
            var a = rows[i];
            var isLck = a.isAllToggle ? !!state.lockAllTv : !!(state.lockAllTv || a.locked);
            var valText = a.isAllToggle
                ? (isLck ? tr('valOn') : tr('valOff'))
                : (isLck ? tr('valLocked') : tr('valFree'));
            var valCls = isLck ? ' locked' : ' free';
            var desc = a.isAllToggle
                ? a.desc
                : (a.isLiveTv
                    ? (isLck ? tr('liveTvLockedDesc') : tr('liveTvFreeDesc'))
                    : (a.isHdmi
                        ? (isLck ? tr('hdmiLockedDesc') : tr('hdmiFreeDesc'))
                        : (isLck ? tr('appLockedDesc') : tr('appFreeDesc'))));

            html += '<div class="menu-item compact' + (i === state.appIdx ? ' focused' : '') + '">'
                + '<div class="menu-left">'
                + '<div class="menu-label">' + escHtml(a.name) + '</div>'
                + '<div class="menu-desc">' + escHtml(desc) + '</div>'
                + '</div>'
                + '<div class="menu-val' + valCls + '">' + escHtml(valText) + '</div>'
                + '</div>';
        }
        if (rows.length > VISIBLE_APP_ROWS) {
            html += '<div class="scroll-hint">' + escHtml(tr('appsScroll', { i: state.appIdx + 1, n: rows.length })) + '</div>';
        }
        elMenuSection.innerHTML = html;
    }

    function toggleSelectedAppRule() {
        var rows = getAppRuleRows();
        if (state.busy || !rows.length) return;
        var app = rows[state.appIdx];
        if (!app) return;

        state.busy = true;
        var curSrcObj = readCurrentTvSource();
        var curSrcType = (curSrcObj && curSrcObj.type) ? curSrcObj.type : '';
        if (app.isAllToggle) {
            var nextAll = !state.lockAllTv;
            api('POST', '/settings', { lockAllTv: nextAll, sourceType: curSrcType, pin: state.sessionPin }, function (err, res, status) {
                state.busy = false;
                if (handleAuthExpired(status)) return;
                if (!err && res && res.ok) {
                    state.lockAllTv = !!res.lockAllTv;
                    state.lockLiveTv = !!res.lockLiveTv;
                    state.lockHdmi = !!res.lockHdmi;
                    state.lockedAppCount = res.lockedAppCount || 0;
                    if (res.sessionMode) state.sessionMode = res.sessionMode;
                    loadApps(function () {
                        if (state.mode === 'app-rules') renderAppList();
                    });
                }
            }, 5000);
            return;
        }

        var nextLocked = !(state.lockAllTv || app.locked);
        api('POST', '/app-rule', { pin: state.sessionPin, appId: app.id, locked: nextLocked, sourceType: curSrcType }, function (err, res, status) {
            state.busy = false;
            if (handleAuthExpired(status)) return;
            if (!err && res && res.ok) {
                state.lockAllTv = !!res.lockAllTv;
                state.lockLiveTv = !!res.lockLiveTv;
                state.lockHdmi = !!res.lockHdmi;
                state.lockedAppCount = res.lockedAppCount || 0;
                loadApps(function () {
                    if (state.mode === 'app-rules') renderAppList();
                });
            }
        }, 5000);
    }

    // ---- Screen: Main TV-Lock Settings Menu ('menu') ------------------------------------------
    function getMenuItems() {
        return [
            { id: 'app-rules', label: tr('mAppsLabel'), desc: tr('mAppsDesc') },
            { id: 'parent-mode', label: tr('mParentLabel'), desc: tr('mParentDesc') },
            { id: 'toggle-wake', label: tr('mWakeLabel'), desc: tr('mWakeDesc') },
            { id: 'lock-now', label: tr('mLockNowLabel'), desc: tr('mLockNowDesc') },
            { id: 'change-pin', label: tr('mPinLabel'), desc: tr('mPinDesc') },
            { id: 'toggle-lang', label: tr('mLangLabel'), desc: tr('mLangDesc') }
        ];
    }

    function lockedSummaryVal() {
        if (state.lockAllTv) return tr('valAll');
        var total = state.lockedAppCount + (state.lockLiveTv ? 1 : 0) + (state.lockHdmi ? 1 : 0);
        if (total === 0) return tr('valAllFree');
        return tr('valLockedCount', { n: total });
    }

    function renderMenu() {
        setScreenView(true);
        elPinSection.className = 'pin-wrap hidden';
        elMenuSection.className = 'menu-list';
        elTitle.textContent = tr('menuTitle');
        setSubtitle(tr('menuSub'), '');

        if (state.sessionMode === 'parent-free') {
            elStatusBadge.textContent = tr('badgeParentActive');
        } else if (state.lockAllTv) {
            elStatusBadge.textContent = tr('badgeAllLocked');
        } else if (state.lockedAppCount > 0 || state.lockLiveTv || state.lockHdmi) {
            elStatusBadge.textContent = lockedSummaryVal();
        } else {
            elStatusBadge.textContent = tr('badgeAllFree');
        }
        elHintFooter.textContent = tr('menuFooter');

        var items = getMenuItems();
        if (state.menuIdx >= items.length) state.menuIdx = items.length - 1;
        if (state.menuIdx < 0) state.menuIdx = 0;

        var rng = getScrollRange(state.menuIdx, items.length);
        var start = rng.start;
        var end = rng.end;

        var html = '';
        for (var i = start; i < end; i++) {
            var it = items[i];
            var val = '';
            var valCls = '';
            if (it.id === 'app-rules') {
                val = lockedSummaryVal();
                valCls = (state.lockAllTv || state.lockedAppCount > 0 || state.lockLiveTv || state.lockHdmi) ? ' locked' : ' free';
            } else if (it.id === 'parent-mode') {
                val = (state.sessionMode === 'parent-free') ? tr('valActive') : tr('valOff');
                valCls = (state.sessionMode === 'parent-free') ? ' free' : '';
            } else if (it.id === 'toggle-wake') {
                val = state.lockOnWake ? tr('valOn') : tr('valOff');
            } else if (it.id === 'lock-now') {
                val = tr('valLockNow');
            } else if (it.id === 'change-pin') {
                val = '••••';
            } else if (it.id === 'toggle-lang') {
                val = tr('valLangName');
            }

            html += '<div class="menu-item compact' + (i === state.menuIdx ? ' focused' : '') + '">'
                + '<div class="menu-left">'
                + '<div class="menu-label">' + escHtml(it.label) + '</div>'
                + '<div class="menu-desc">' + escHtml(it.desc) + '</div>'
                + '</div>'
                + '<div class="menu-val' + valCls + '">' + escHtml(val) + '</div>'
                + '</div>';
        }
        if (items.length > VISIBLE_APP_ROWS) {
            html += '<div class="scroll-hint">' + escHtml(tr('menuScroll', { i: state.menuIdx + 1, n: items.length })) + '</div>';
        }
        elMenuSection.innerHTML = html;
    }

    function enterMenuFromPin() {
        state.mode = 'menu';
        state.menuIdx = 0;
        state.menuEnteredAt = Date.now();
        renderMenu();
        closeSamsung123Bar();
    }

    function enterPinMode(mode, title, subtitle, shouldAutoOpenBar) {
        setScreenView(false);
        state.mode = mode;
        state.pin = '';
        elMenuSection.className = 'menu-list hidden';
        elPinSection.className = 'pin-wrap';
        elTitle.textContent = title;
        setSubtitle(subtitle, '');
        elStatusBadge.textContent = state.locked ? tr('badgeLocked') : tr('badgePin');
        if (state.locked && state.canCancelBlock && state.blockedApp) {
            elHintFooter.textContent = tr('hint123Cancel');
        } else {
            elHintFooter.textContent = tr('hint123');
        }
        renderDots(false);
        if (shouldAutoOpenBar && !state.waitTimer) {
            setTimeout(openSamsung123Bar, 350);
        }
    }

    function startWaitCountdown(ms, skipCloseBar) {
        var wasWaiting = !!state.waitTimer;
        if (state.waitTimer) clearInterval(state.waitTimer);
        if (!wasWaiting && !skipCloseBar) closeSamsung123Bar();
        var until = Date.now() + ms;
        function tick() {
            var left = Math.ceil((until - Date.now()) / 1000);
            if (left <= 0) {
                clearInterval(state.waitTimer);
                state.waitTimer = null;
                setSubtitle(tr('enterPinSub'), '');
                renderDots(false);
                openSamsung123Bar();
                return;
            }
            setSubtitle(tr('waitCooldownSub', { s: left }), 'error');
        }
        tick();
        state.waitTimer = setInterval(tick, 500);
    }

    function flashWrongPin(waitMs, customMsg) {
        state.pin = '';
        renderDots(true);
        if (waitMs && waitMs > 0) {
            startWaitCountdown(waitMs, false);
        } else {
            setSubtitle(customMsg || tr('wrongPinSub'), 'error');
            setTimeout(function () {
                renderDots(false);
            }, 650);
        }
    }

    // ---- PIN Completion Logic -----------------------------------------------------------------
    function onFourDigits(pin) {
        if (state.busy) return;

        if (state.mode === 'setup-new') {
            state.tempPin = pin;
            enterPinMode('setup-confirm', tr('setupConfirmTitle'), tr('setupConfirmSub'), false);
            return;
        }

        if (state.mode === 'setup-confirm') {
            if (pin !== state.tempPin) {
                state.tempPin = '';
                enterPinMode('setup-new', tr('setupNewTitle'), tr('setupMismatchSub'), false);
                elSubtitle.className = 'subtitle error';
                return;
            }
            state.busy = true;
            setSubtitle(tr('setupSavingSub'), '');
            api('POST', '/setup', { currentPin: state.curPinForChange, newPin: pin }, function (err, res) {
                state.busy = false;
                state.curPinForChange = '';
                if (err || !res || !res.ok) {
                    var errMsg = (res && res.errorCode === 'wrong_current_pin') ? tr('changeCurWrong') : tr('setupErrorSub');
                    enterPinMode('setup-new', tr('setupNewTitle'), errMsg, false);
                    elSubtitle.className = 'subtitle error';
                    return;
                }
                state.hasPin = true;
                state.locked = false;
                state.sessionMode = res.sessionMode || 'watch';
                state.sessionPin = pin;
                setTvMute(false);
                loadApps();
                enterMenuFromPin();
            }, 12000);
            return;
        }

        if (state.mode === 'change-cur') {
            state.busy = true;
            api('POST', '/verify', { pin: pin }, function (err, res) {
                state.busy = false;
                if (!err && res && res.ok) {
                    state.curPinForChange = pin;
                    enterPinMode('setup-new', tr('setupNewTitle'), tr('setupChooseNewSub'), false);
                } else {
                    flashWrongPin(res && res.waitLeftMs, tr('changeCurWrong'));
                }
            }, 12000);
            return;
        }

        if (state.mode === 'verify-menu') {
            state.busy = true;
            api('POST', '/verify', { pin: pin }, function (err, res) {
                state.busy = false;
                if (!err && res && res.ok) {
                    state.sessionPin = pin;
                    loadApps();
                    enterMenuFromPin();
                } else {
                    flashWrongPin(res && res.waitLeftMs);
                }
            }, 12000);
            return;
        }

        // 'unlock' — ALWAYS direct unlock with NO intermediate menu!
        state.busy = true;

        if (state.blockedApp && state.blockedApp.id) {
            var appToOpen = state.blockedApp;
            api('POST', '/allow-app', { pin: pin, appId: appToOpen.id }, function (err, res) {
                if (!err && res && res.ok) {
                    state.locked = false;
                    state.sessionMode = 'single-app';
                    state.blockedApp = null;
                    state.canCancelBlock = false;
                    state.sessionPin = '';
                    setTvMute(false);
                    setSubtitle(tr('appUnlockedSub', { app: appToOpen.name }), 'ok');
                    closeSamsung123Bar(function () {
                        state.busy = false;
                        exitAfterAppRestore();
                    });
                } else {
                    state.busy = false;
                    flashWrongPin(res && res.waitLeftMs);
                }
            }, 12000);
            return;
        }

        api('POST', '/unlock-livetv', { pin: pin }, function (err, res) {
            if (!err && res && res.ok) {
                state.locked = false;
                state.sessionMode = 'watch';
                state.sessionPin = '';
                setTvMute(false);
                setSubtitle(tr('unlockedSub'), 'ok');
                closeSamsung123Bar(function () {
                    state.busy = false;
                    exitAfterAppRestore();
                });
            } else {
                state.busy = false;
                flashWrongPin(res && res.waitLeftMs);
            }
        }, 12000);
    }

    function pushDigit(d) {
        if (state.busy || state.waitTimer || state.pin.length >= 4) return;
        state.pin += d;
        renderDots(false);
        if (state.pin.length === 4) {
            var completed = state.pin;
            setTimeout(function () { onFourDigits(completed); }, 80);
        }
    }

    function popDigit() {
        if (state.busy || state.pin.length === 0) return;
        state.pin = state.pin.slice(0, -1);
        renderDots(false);
    }

    function activateMenuItem() {
        if (state.busy) return;
        var items = getMenuItems();
        var item = items[state.menuIdx];
        if (!item) return;

        if (item.id === 'app-rules') {
            openAppRules();
        } else if (item.id === 'parent-mode') {
            state.busy = true;
            var nextParent = (state.sessionMode !== 'parent-free');
            api('POST', '/parent-mode', { enable: nextParent, pin: state.sessionPin }, function (err, res, status) {
                state.busy = false;
                if (handleAuthExpired(status)) return;
                if (!err && res && res.ok) {
                    state.sessionMode = res.sessionMode;
                    renderMenu();
                }
            }, 5000);
        } else if (item.id === 'toggle-wake') {
            state.busy = true;
            var nextWake = !state.lockOnWake;
            api('POST', '/settings', { lockOnWake: nextWake, pin: state.sessionPin }, function (err, res, status) {
                state.busy = false;
                if (handleAuthExpired(status)) return;
                if (!err && res && res.ok) {
                    state.lockOnWake = res.lockOnWake;
                    renderMenu();
                }
            }, 5000);
        } else if (item.id === 'lock-now') {
            api('POST', '/lock', {}, function (err, res) {
                if (!err && res && res.ok) {
                    state.locked = true;
                    state.sessionMode = 'locked';
                    state.sessionPin = '';
                    state.blockedApp = null;
                    state.canCancelBlock = false;
                    setTvMute(true);
                    enterPinMode('unlock', tr('tvLockedTitle'), tr('enterPinSub'), true);
                }
            });
        } else if (item.id === 'change-pin') {
            enterPinMode('change-cur', tr('changeCurTitle'), tr('changeCurSub'), true);
        } else if (item.id === 'toggle-lang') {
            state.busy = true;
            var nextLang = (state.lang === 'en') ? 'de' : 'en';
            api('POST', '/settings', { lang: nextLang, pin: state.sessionPin }, function (err, res, status) {
                state.busy = false;
                if (handleAuthExpired(status)) return;
                if (!err && res && res.ok) {
                    state.lang = res.lang || nextLang;
                    document.documentElement.lang = state.lang;
                    renderMenu();
                    loadApps();
                }
            }, 5000);
        }
    }

    // ---- Keyboard / Remote Handler ------------------------------------------------------------
    document.addEventListener('keydown', function (e) {
        var k = e.keyCode;
        e.preventDefault();
        e.stopPropagation();

        if (state.locked && (k === 447 || k === 448 || k === 449)) {
            setTvMute(true);
            return;
        }

        if (state.mode === 'app-rules') {
            var rLen = getAppRuleRows().length;
            if (k === 38 && rLen > 0) {
                state.appIdx = (state.appIdx + rLen - 1) % rLen;
                renderAppList();
            } else if (k === 40 && rLen > 0) {
                state.appIdx = (state.appIdx + 1) % rLen;
                renderAppList();
            } else if (k === 13) {
                toggleSelectedAppRule();
            } else if (k === 10009 || k === 8 || k === 27) {
                state.mode = 'menu';
                state.menuEnteredAt = Date.now();
                renderMenu();
            }
            return;
        }

        if (state.mode === 'menu') {
            var mLen = getMenuItems().length;
            if (k === 38) {
                state.menuIdx = (state.menuIdx + mLen - 1) % mLen;
                renderMenu();
            } else if (k === 40) {
                state.menuIdx = (state.menuIdx + 1) % mLen;
                renderMenu();
            } else if (k === 13) {
                activateMenuItem();
            } else if (k === 10009 || k === 8 || k === 27) {
                if (Date.now() - state.menuEnteredAt < 700) return;
                hideApp();
            }
            return;
        }

        if (k >= 48 && k <= 57) {
            pushDigit(String(k - 48));
            return;
        }
        if (k >= 96 && k <= 105) {
            pushDigit(String(k - 96));
            return;
        }

        if (k === 13) {
            openSamsung123Bar();
            return;
        }

        if (k === 37 && state.pin.length > 0) {
            popDigit();
            return;
        }

        if (k === 10009 || k === 8 || k === 27) {
            if (state.pin.length > 0) {
                popDigit();
            } else if ((state.mode === 'change-cur' || state.mode === 'setup-new' || state.mode === 'setup-confirm') && state.hasPin) {
                state.mode = 'menu';
                state.menuEnteredAt = Date.now();
                renderMenu();
            } else if (!state.locked && state.mode === 'verify-menu') {
                hideApp();
            } else if (state.locked && state.mode === 'unlock' && state.canCancelBlock && state.blockedApp && !state.busy) {
                state.busy = true;
                api('POST', '/cancel-app-lock', {}, function (err, res) {
                    state.busy = false;
                    if (!err && res && res.ok) {
                        state.locked = false;
                        state.sessionMode = 'watch';
                        state.blockedApp = null;
                        state.canCancelBlock = false;
                        hideApp();
                    }
                }, 4000);
            }
        }
    });

    // ---- Hidden TV-Window Source Reporter (MessagePort on-demand + hide hook) -----------------
    // Tizen MessagePort wakes this hidden WebView on demand even when Chromium 69 throttles timers!
    function readCurrentTvSource() {
        if (typeof tizen === 'undefined' || !tizen.tvwindow || typeof tizen.tvwindow.getSource !== 'function') {
            return null;
        }
        try {
            var src = tizen.tvwindow.getSource();
            if (!src) return null;
            return {
                type: src.type ? String(src.type).toUpperCase() : '',
                number: typeof src.number === 'number' ? src.number : 0,
                signal: (typeof src.signal === 'boolean') ? src.signal : null
            };
        } catch (e) {
            return null;
        }
    }

    function reportTvSourceNow() {
        if (!document.hidden) return;
        var payload = readCurrentTvSource();
        if (!payload) return;
        api('POST', '/source', payload, function () {}, 2000);
    }

    // Keep strong reference so V8 / Chromium 69 never garbage-collects the MessagePort listener!
    var uiMsgPort = null;
    var uiMsgListenerId = null;

    function initUiMessagePort() {
        if (uiMsgPort) return;
        if (typeof tizen === 'undefined' || !tizen.messageport || !tizen.messageport.requestLocalMessagePort) return;
        try {
            uiMsgPort = tizen.messageport.requestLocalMessagePort('TVLOCK_UI');
            window.__tvlockUiPort = uiMsgPort;
            uiMsgListenerId = uiMsgPort.addMessagePortListener(function (data, remotePort) {
                if (!document.hidden) {
                    if (remotePort) {
                        try { remotePort.sendMessage([{ key: 'json', value: JSON.stringify({ visible: true }) }]); } catch (e0) {}
                    }
                    return;
                }
                var payload = readCurrentTvSource();
                if (!payload) {
                    if (remotePort) {
                        try { remotePort.sendMessage([{ key: 'json', value: JSON.stringify({ error: true }) }]); } catch (e2) {}
                    }
                    return;
                }
                var sentViaPort = false;
                if (remotePort) {
                    try {
                        remotePort.sendMessage([{ key: 'json', value: JSON.stringify(payload) }]);
                        sentViaPort = true;
                    } catch (e1) {}
                }
                if (!sentViaPort) {
                    api('POST', '/source', payload, function () {}, 2000);
                }
            });
            window.__tvlockUiListenerId = uiMsgListenerId;
        } catch (e) {
            uiMsgPort = null;
        }
    }
    initUiMessagePort();

    // ---- Instant Home-Button Reflex + Smooth Background Hide ----------------------------------
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
            state.wasHidden = true;
            state.osdMayBeOpen = false;
            state.sessionPin = '';
            setTimeout(reportTvSourceNow, 350);
            if (state.exitingToApp) {
                state.exitingToApp = false;
                state.mode = 'loading';
                state.pin = '';
                return;
            }
            if (!state.locked || state.mode === 'menu' || state.mode === 'app-rules') {
                state.mode = 'loading';
                state.pin = '';
            }
            if (state.locked && state.hasPin && !state.busy) {
                api('GET', '/away', null, function (err, res) {
                    if (!err && res && res.locked === false) {
                        state.locked = false;
                    }
                }, 1500);
                setTimeout(function () {
                    if (!document.hidden || !state.locked || state.busy) return;
                    if (typeof tizen !== 'undefined' && tizen.application) {
                        try {
                            var resume = new tizen.ApplicationControl('http://samsung.com/appcontrol/operation/eden_resume');
                            tizen.application.launchAppControl(resume, APP_ID, function () {}, function () {});
                        } catch (err) {}
                    }
                }, 180);
            }
        } else if (state.wasHidden) {
            state.wasHidden = false;
            updateClock();
            syncWithService(0, true);
        }
    });

    function proceedAfterSync(fromResume, inCooldown) {
        if (!state.hasPin) {
            setTvMute(false);
            enterPinMode('setup-new', tr('setupWelcomeTitle'), tr('setupWelcomeSub'), !inCooldown);
            return;
        }

        if (state.locked) {
            setTvMute(true);
            var lockTitle = (state.blockedApp && state.blockedApp.name)
                ? tr('appLockedTitle', { app: state.blockedApp.name })
                : (state.blockedSource === 'hdmi'
                    ? tr('hdmiLockedTitle')
                    : ((state.lockAllTv || state.blockedSource === 'any') ? tr('tvLockedTitle') : tr('liveTvLockedTitle')));
            if (state.mode !== 'unlock') {
                enterPinMode('unlock', lockTitle, tr('enterPinSub'), !inCooldown);
            } else {
                elTitle.textContent = lockTitle;
                if (fromResume && !inCooldown) setTimeout(openSamsung123Bar, 350);
            }
            return;
        }

        setTvMute(false);
        if (state.mode !== 'menu' && state.mode !== 'app-rules'
            && state.mode !== 'change-cur' && state.mode !== 'setup-new' && state.mode !== 'setup-confirm') {
            enterPinMode('verify-menu', tr('verifyMenuTitle'), tr('verifyMenuSub'), !inCooldown);
        }
    }

    // ---- Initial Sync with Guard Service ------------------------------------------------------
    function syncWithService(attempt, fromResume) {
        api('GET', '/status', null, function (err, res) {
            if (err || !res || !res.ok) {
                if (attempt === 0 || attempt === 10) startGuardService();
                if (attempt >= 12) {
                    setSubtitle(tr('serviceStartingSub'), 'error');
                }
                var retryDelay = (attempt < 25) ? 400 : 1500;
                setTimeout(function () { syncWithService(attempt + 1, fromResume); }, retryDelay);
                return;
            }
            state.lang = (res.lang === 'de') ? 'de' : 'en';
            document.documentElement.lang = state.lang;
            state.hasPin = !!res.hasPin;
            state.locked = !!res.locked;
            state.lockAllTv = !!res.lockAllTv;
            state.lockLiveTv = !!res.lockLiveTv;
            state.lockHdmi = !!res.lockHdmi;
            state.lockOnWake = res.lockOnWake !== false;
            state.lockedAppCount = res.lockedAppCount || 0;
            state.sessionMode = res.sessionMode || 'watch';
            state.blockedApp = res.blockedApp || null;
            state.blockedSource = res.blockedSource || null;
            state.canCancelBlock = !!res.canCancelBlock;

            var inCooldown = res.waitLeftMs > 0;
            proceedAfterSync(fromResume, inCooldown);
            if (inCooldown) {
                startWaitCountdown(res.waitLeftMs, true);
            }
        });
    }

    registerRemoteKeys();
    startGuardService(function () {
        syncWithService(0, false);
    });
})();
