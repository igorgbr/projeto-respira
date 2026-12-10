'use strict';

const fs = require('fs');
const { execFile } = require('child_process');
const path = require('path');
const { app, BrowserWindow, Menu, Notification, Tray, dialog, screen, session } = require('electron');
const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');
const strings = require('./strings');

// The key lives only in .env (git-ignored), never in the source or the bundle.
process.loadEnvFile(path.join(__dirname, '.env'));
const API_KEY = process.env.SMARTSPECTRA_API_KEY;
if (!API_KEY) {
    console.error('Missing SMARTSPECTRA_API_KEY: copy .env.example to .env and fill it in.');
    process.exit(1);
}

// Tuning knobs. Each measurement costs credits (1 credit = 30 s), so measure briefly and rarely.
const SAMPLE_EVERY_MIN = Number(process.env.SAMPLE_EVERY_MIN) || 20;
const SAMPLE_SECONDS = 45;
const TENSE_FACTOR = 1.25;  // "tense" = 25% faster than your own normal
const MIN_SAMPLES = 5;      // learn your normal before judging anything
const HISTORY = 30;         // how many past measurements make up "your normal"
const RETRY_MIN = 5;        // talking (maybe a call): measure again a bit later
const SNOOZE_MIN = 10;      // "Snooze" on the break screen

const historyFile = () => path.join(app.getPath('userData'), 'history.json');
function loadHistory() {
    try { return JSON.parse(fs.readFileSync(historyFile(), 'utf8')); } catch { return []; }
}
function median(xs) {
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

let tray;
let t;               // user-facing text, picked from the system language once the app is ready
let busy = false;    // one camera user at a time: a measurement or a break
let paused = false;  // user turned measurements off from the tray
let lastRate = null; // shown in the tray tooltip
let lastProblem = ''; // why the last measurement failed, if it did
let miniPos = null;   // where the user dragged the measuring window (X11, Windows, macOS)

function openPage(page, bounds) {
    const win = new BrowserWindow({
        ...bounds,  // the break fills the screen; a measurement is a small corner window
        alwaysOnTop: true,
        backgroundColor: '#0e1116',
        webPreferences: {
            preload: require.resolve('@smartspectra/node-sdk/preload'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            backgroundThrottling: false,  // an unfocused measuring window must keep its frame rate
        },
    });
    bindSmartSpectraIpc(win);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    // ponytail: key goes to the renderer as a query param of a local file, so no extra preload is needed.
    win.loadFile(path.join(__dirname, page), { query: { key: API_KEY, seconds: String(SAMPLE_SECONDS) } });
    busy = true;
    win.on('closed', () => { busy = false; updateTray(); });
    return win;
}

function openPause() {
    if (busy) return;
    const win = openPage('pause.html', { fullscreen: true });
    // ponytail: same title channel as the measuring window. "snooze" = come back in SNOOZE_MIN.
    win.on('page-title-updated', (_e, title) => {
        if (title !== 'snooze') return;
        win.destroy();
        setTimeout(openPause, SNOOZE_MIN * 60 * 1000);
    });
}

function measure() {
    if (busy || paused) return;
    // Never measure in secret: announce every time the camera turns on.
    new Notification({ title: 'Respira', body: t.measuring(SAMPLE_SECONDS) }).show();
    tray.setToolTip(t.measuringTip);
    // Blink the tray icon red while the camera is on, like a recording light.
    let red = false;
    const blink = setInterval(() => {
        red = !red;
        tray.setImage(path.join(__dirname, red ? 'icon-rec.png' : 'icon.png'));
    }, 600);
    // Bottom-right corner, next to the clock. Not focusable, so it never steals your typing.
    // Wayland ignores x/y: on KDE, kwin-corner.js does the placing (see useKwinCorner).
    const { workArea } = screen.getPrimaryDisplay();
    const [w, h] = [300, 245];
    const win = openPage('sample.html', {
        width: w, height: h,
        x: miniPos?.[0] ?? workArea.x + workArea.width - w - 12,
        y: miniPos?.[1] ?? workArea.y + workArea.height - h - 12,
        frame: false, resizable: false, focusable: false, skipTaskbar: true,
    });
    win.on('moved', () => { miniPos = win.getPosition(); });
    win.on('closed', () => { clearInterval(blink); tray.setImage(path.join(__dirname, 'icon.png')); });
    const giveUp = setTimeout(() => win.destroy(), (SAMPLE_SECONDS + 30) * 1000);
    // ponytail: the sandboxed page reports its result through the window title, so no extra IPC is needed.
    win.on('page-title-updated', (_e, title) => {
        if (!title.startsWith('result:')) return;
        clearTimeout(giveUp);
        win.destroy();
        const { rate, problem, talking } = JSON.parse(title.slice('result:'.length));
        if (talking) {
            // Don't interrupt a call, and don't trust a rate measured while talking.
            lastProblem = t.talking;
            updateTray();
            return setTimeout(measure, RETRY_MIN * 60 * 1000);
        }
        lastProblem = rate == null ? problem : '';
        if (rate != null) return record(rate);
        // Nothing measured: say why, so the user can fix framing or light instead of waiting forever.
        new Notification({ title: 'Respira', body: t.couldNotMeasure(problem) }).show();
        updateTray();
    });
}

function record(rate) {
    const history = loadHistory();
    const tense = history.length >= MIN_SAMPLES && rate > median(history) * TENSE_FACTOR;
    history.push(rate);
    fs.writeFileSync(historyFile(), JSON.stringify(history.slice(-HISTORY)));
    lastRate = rate;
    updateTray();
    if (tense) openPause();
}

// First run: explain exactly what the camera does and ask before ever turning it on.
async function askConsent() {
    const file = path.join(app.getPath('userData'), 'consent.json');
    if (fs.existsSync(file)) return true;
    const { response } = await dialog.showMessageBox({
        type: 'question',
        title: t.consentTitle,
        message: t.consentQuestion,
        detail: t.consentDetail(SAMPLE_EVERY_MIN, SAMPLE_SECONDS, historyFile()).join('\n'),
        buttons: [t.agree, t.notNow],
        defaultId: 0,
        cancelId: 1,
    });
    if (response !== 0) return false;
    fs.writeFileSync(file, JSON.stringify({ acceptedAt: new Date().toISOString() }));
    return true;
}

// On KDE, ask KWin to run kwin-corner.js so the measuring window lands next to the clock.
// Elsewhere (or if anything fails) the window simply opens where the desktop puts it.
function useKwinCorner() {
    if (!/KDE/.test(process.env.XDG_CURRENT_DESKTOP || '')) return;
    const kwin = (method, ...args) => new Promise((done) => execFile('dbus-send',
        ['--session', '--print-reply', '--dest=org.kde.KWin', '/Scripting', `org.kde.kwin.Scripting.${method}`, ...args],
        () => done()));
    kwin('unloadScript', 'string:respira')  // drop a copy left by an earlier run
        .then(() => kwin('loadScript', `string:${path.join(__dirname, 'kwin-corner.js')}`, 'string:respira'))
        .then(() => kwin('start'));
    app.on('will-quit', () => execFile('dbus-send',
        ['--session', '--dest=org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting.unloadScript', 'string:respira']));
}

function updateTray() {
    const history = loadHistory();
    const normal = history.length >= MIN_SAMPLES ? `${median(history).toFixed(0)} ${t.perMin}` : t.learning(history.length, MIN_SAMPLES);
    tray.setToolTip(`Respira\n${t.yourNormal}: ${normal}${lastRate ? `\n${t.last}: ${lastRate.toFixed(0)} ${t.perMin}` : ''}${lastProblem ? `\n${t.couldNotMeasure(lastProblem)}` : ''}`);
    tray.setContextMenu(Menu.buildFromTemplate([
        { label: t.breatheNow, click: openPause },
        { label: t.measureNow, click: measure, enabled: !paused },
        { label: t.pauseMeasurements, type: 'checkbox', checked: paused, click: (item) => { paused = item.checked; updateTray(); } },
        { label: t.deleteHistory, click: () => { fs.rmSync(historyFile(), { force: true }); updateTray(); } },
        { type: 'separator' },
        { label: t.quit, click: () => app.quit() },
    ]));
}

app.whenReady().then(async () => {
    t = strings(app.getLocale());
    if (!(await askConsent())) return app.quit();
    // Camera only, and only for our own local pages.
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const types = details?.mediaTypes ?? [];
        const cameraOnly = types.length === 1 && types[0] === 'video';
        callback(permission === 'media' && cameraOnly && wc.getURL().startsWith('file://'));
    });
    useKwinCorner();
    tray = new Tray(path.join(__dirname, 'icon.png'));
    updateTray();
    setInterval(measure, SAMPLE_EVERY_MIN * 60 * 1000);
});

// Closing the break window must not quit the app: it lives in the tray.
app.on('window-all-closed', () => {});
