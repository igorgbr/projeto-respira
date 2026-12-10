'use strict';

const { SmartSpectraSDK, ValidationCode } = require('@smartspectra/node-sdk/renderer');
const { decodeMetrics } = require('@smartspectra/node-sdk/messages');
const t = require('./strings')(navigator.language);

// Tuning knobs: calm pace is ~6 breaths/min, unlock once you stay under TARGET for HOLD_MS.
const TARGET = 10;        // breaths per minute
const HOLD_MS = 15000;    // how long the calm rate must last
const PACE_MS = 5000;     // 5 s in + 5 s out = 6 breaths/min

const $ = (id) => document.getElementById(id);
$('unlock').textContent = t.unlockBelow(TARGET);
$('cue').textContent = t.inhale;
$('exit').textContent = t.exit;
document.documentElement.lang = navigator.language;

// Guide animation: the ball grows while you breathe in and shrinks while you breathe out.
let inhale = false;
setInterval(() => {
    inhale = !inhale;
    $('ball').classList.toggle('in', inhale);
    $('cue').textContent = inhale ? t.inhale : t.exhale;
}, PACE_MS);

const sdk = new SmartSpectraSDK({
    apiKey: new URLSearchParams(location.search).get('key'),
    enableTelemetry: false,  // nothing leaves the machine besides the key check
});

sdk.on('streamAvailable', (stream) => { $('cam').srcObject = stream; });
sdk.on('validationStatus', (code, _ts, hint) => {
    $('hint').textContent = code === ValidationCode.kOk ? '' : (t.hints[code] || hint || '');
});
sdk.on('error', (code, message) => { $('hint').textContent = `${t.error} ${code}: ${message}`; });

let calmSince = null;
sdk.on('metrics', (buf) => {
    const rate = decodeMetrics(buf).breathing?.rate?.at(-1)?.value;
    if (rate == null) return;
    $('rate').textContent = rate.toFixed(0);
    if (rate > TARGET) { calmSince = null; return; }
    calmSince ??= Date.now();
    if (Date.now() - calmSince >= HOLD_MS) unlock();
});

let done = false;
async function unlock() {
    if (done) return;
    done = true;
    try { await sdk.stop(); } finally { sdk.destroy(); window.close(); }
}
$('exit').addEventListener('click', unlock);

sdk.start().catch((err) => { $('hint').textContent = `${t.error}: ${err.message}`; });
