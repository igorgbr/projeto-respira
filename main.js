'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Menu, Notification, Tray, session } = require('electron');
const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');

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
let busy = false;    // one camera user at a time: a measurement or a break
let paused = false;  // user turned measurements off from the tray

function openPage(page, show) {
    const win = new BrowserWindow({
        show,
        fullscreen: show,
        alwaysOnTop: show,
        backgroundColor: '#0e1116',
        webPreferences: {
            preload: require.resolve('@smartspectra/node-sdk/preload'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            backgroundThrottling: false,  // the hidden measuring window must keep its frame rate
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
    if (!busy) openPage('pause.html', true);
}

function measure() {
    if (busy || paused) return;
    // Never measure in secret: announce every time the camera turns on.
    new Notification({ title: 'Respira', body: `Medindo sua respiração por ${SAMPLE_SECONDS} s (câmera ligada).` }).show();
    tray.setToolTip('Respira: medindo…');
    const win = openPage('sample.html', false);
    const giveUp = setTimeout(() => win.destroy(), (SAMPLE_SECONDS + 30) * 1000);
    // ponytail: the sandboxed page reports its result through the window title, so no extra IPC is needed.
    win.on('page-title-updated', (_e, title) => {
        if (!title.startsWith('result:')) return;
        clearTimeout(giveUp);
        win.destroy();
        const rate = parseFloat(title.slice('result:'.length));
        if (Number.isFinite(rate)) record(rate);
    });
}

function record(rate) {
    const history = loadHistory();
    const tense = history.length >= MIN_SAMPLES && rate > median(history) * TENSE_FACTOR;
    history.push(rate);
    fs.writeFileSync(historyFile(), JSON.stringify(history.slice(-HISTORY)));
    updateTray(rate);
    if (tense) openPause();
}

function updateTray(last) {
    const history = loadHistory();
    const normal = history.length >= MIN_SAMPLES ? `${median(history).toFixed(0)} resp/min` : `aprendendo (${history.length}/${MIN_SAMPLES})`;
    tray.setToolTip(`Respira\nSeu normal: ${normal}${last ? `\nÚltima: ${last.toFixed(0)} resp/min` : ''}`);
    tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'Respirar agora', click: openPause },
        { label: 'Medir agora', click: measure, enabled: !paused },
        { label: 'Pausar medições', type: 'checkbox', checked: paused, click: (item) => { paused = item.checked; updateTray(); } },
        { type: 'separator' },
        { label: 'Sair', click: () => app.quit() },
    ]));
}

app.whenReady().then(() => {
    // Camera only, and only for our own local pages.
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const types = details?.mediaTypes ?? [];
        const cameraOnly = types.length === 1 && types[0] === 'video';
        callback(permission === 'media' && cameraOnly && wc.getURL().startsWith('file://'));
    });
    tray = new Tray(path.join(__dirname, 'icon.png'));
    updateTray();
    setInterval(measure, SAMPLE_EVERY_MIN * 60 * 1000);
});

// Closing the break window must not quit the app: it lives in the tray.
app.on('window-all-closed', () => {});
