'use strict';

// Small corner window: measure breathing for a few seconds while showing the camera and live framing
// advice, then report the median rate to the main process via the window title.
const { SmartSpectraSDK, ValidationCode, MetricType, breathingMetrics } = require('@smartspectra/node-sdk/renderer');
const { decodeMetrics } = require('@smartspectra/node-sdk/messages');
const t = require('./strings')(navigator.language);

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const seconds = Number(params.get('seconds'));
const rates = [];

// Breathing plus talking detection: talking skews the breathing rate, and you may be on a call.
const sdk = new SmartSpectraSDK({
    apiKey: params.get('key'),
    requestedMetrics: [...breathingMetrics, MetricType.TALKING],
    enableTelemetry: false,
});
let talkingFrames = 0;
let faceFrames = 0;
sdk.on('streamAvailable', (stream) => { $('cam').srcObject = stream; });
sdk.on('metrics', (buf) => {
    const m = decodeMetrics(buf);
    const rate = m.breathing?.rate?.at(-1)?.value;
    if (rate != null) rates.push(rate);
    for (const s of m.face?.talking ?? []) {
        faceFrames++;
        if (s.detected) talkingFrames++;
    }
    showHint();
});

// Bad framing for GIVE_UP_MS in a row ends the measurement early, so it doesn't burn credits for nothing.
const GIVE_UP_MS = 15000;
let problem = '';
let framingOk = true;
let badSince = null;
sdk.on('validationStatus', (code, _ts, hint) => {
    // Camera tuning is the camera settling its exposure, not a framing problem.
    framingOk = code === ValidationCode.kOk || code === ValidationCode.kCameraTuning;
    if (framingOk) badSince = null;
    else { problem = t.hints[code] || hint || `code ${code}`; badSince ??= Date.now(); }
    showHint();
});

// One place decides the message, so the two SDK events can't overwrite each other (that caused flicker).
// Priority: talking, then a framing problem, then "all good".
const isTalking = () => talkingFrames > faceFrames * 0.3;
function showHint() {
    const ok = framingOk && !isTalking();
    $('hint').textContent = isTalking() ? t.talking : framingOk ? t.framingOk : problem;
    $('hint').className = ok ? 'ok' : '';
    document.body.classList.toggle('ok', ok);
}
sdk.on('error', (code, message) => { problem = message || `error ${code}`; finish(); });

let done = false;
async function finish() {
    if (done) return;
    done = true;
    try { await sdk.stop(); } catch { /* already stopped */ }
    sdk.destroy();
    rates.sort((a, b) => a - b);
    // ponytail: the result travels in the window title (see main.js). No rate means "tell the user why".
    document.title = 'result:' + JSON.stringify({ rate: rates.length ? rates[rates.length >> 1] : null, problem, talking: isTalking() });
}

sdk.start().then(
    () => {
        const end = Date.now() + seconds * 1000;
        // One tick per second: countdown, and the give-up check (the SDK may report a status only when it changes).
        const tick = setInterval(() => {
            const left = Math.ceil((end - Date.now()) / 1000);
            $('left').textContent = t.measuringLeft(Math.max(left, 0));
            if (left <= 0 || (badSince && Date.now() - badSince >= GIVE_UP_MS)) {
                clearInterval(tick);
                finish();
            }
        }, 1000);
    },
    (err) => { problem = err.message; finish(); },
);
