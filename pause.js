'use strict';

const { SmartSpectraSDK, ValidationCode, MetricType, breathingMetrics } = require('@smartspectra/node-sdk/renderer');
const { decodeMetrics } = require('@smartspectra/node-sdk/messages');
const t = require('./strings')(navigator.language);

// Tuning knobs: calm pace is ~6 breaths/min, unlock once you stay under TARGET for HOLD_MS.
const TARGET = 10;        // breaths per minute
const HOLD_MS = 15000;    // how long the calm rate must last
const PACE_MS = 5000;     // 5 s in + 5 s out = 6 breaths/min

const $ = (id) => document.getElementById(id);
$('unlock').textContent = t.unlockBelow(TARGET);
$('cue').textContent = t.ready;
$('start').textContent = t.start;
$('exit').textContent = t.exit;
$('snooze').textContent = t.snooze;
document.documentElement.lang = navigator.language;

// Soft guide tone, for breathing with your eyes closed: rises while breathing in, falls while breathing out.
const audio = new AudioContext();
let soundOn = true;
$('sound').textContent = t.sound(soundOn);
$('sound').addEventListener('click', () => { soundOn = !soundOn; $('sound').textContent = t.sound(soundOn); });
function tone(up) {
    if (!soundOn) return;
    const now = audio.currentTime;
    const seconds = PACE_MS / 1000;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.setValueAtTime(up ? 196 : 294, now);
    osc.frequency.linearRampToValueAtTime(up ? 294 : 196, now + seconds);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.04, now + seconds / 2);  // quiet swell, never a beep
    gain.gain.linearRampToValueAtTime(0, now + seconds);
    osc.connect(gain).connect(audio.destination);
    osc.start(now);
    osc.stop(now + seconds);
}

// Guide animation: the ball grows while you breathe in and shrinks while you breathe out.
let inhale = false;
function guideStep() {
    if (celebrating) return;
    inhale = !inhale;
    tone(inhale);
    $('ball').classList.toggle('in', inhale);
    $('cue').textContent = inhale ? t.inhale : t.exhale;
}

const sdk = new SmartSpectraSDK({
    apiKey: new URLSearchParams(location.search).get('key'),
    // Pulse is shown as a companion number only; unlocking depends on breathing alone.
    requestedMetrics: [...breathingMetrics, MetricType.PULSE_RATE],
    enableTelemetry: false,  // nothing leaves the machine besides the key check
});

sdk.on('streamAvailable', (stream) => { $('cam').srcObject = stream; });
sdk.on('validationStatus', (code, _ts, hint) => {
    $('hint').textContent = code === ValidationCode.kOk ? '' : (t.hints[code] || hint || '');
});
sdk.on('error', (code, message) => { $('hint').textContent = `${t.error} ${code}: ${message}`; });

// Live chart of your breathing rate (last CHART_S seconds) against the dashed target line.
// Redrawn every animation frame, not only when the SDK sends a value (~1.5 s), so it scrolls smoothly.
const CHART_S = 60;
const points = [];  // [seconds since start, rate]
let t0 = Date.now();
function draw() {
    const now = (Date.now() - t0) / 1000;
    const top = Math.max(25, ...points.map(([, r]) => r));
    const start = Math.max(0, now - CHART_S);  // fills from the left, then scrolls
    const x = (sec) => (480 * (sec - start)) / CHART_S;
    const y = (r) => 140 - (140 * r) / top;
    $('target').setAttribute('y1', y(TARGET));
    $('target').setAttribute('y2', y(TARGET));
    // Extend the last value to "now" so the line keeps moving between SDK updates.
    const pts = points.length ? [...points, [now, points.at(-1)[1]]] : [];
    $('line').setAttribute('points', pts.map(([sec, r]) => `${x(sec)},${y(r)}`).join(' '));
    const held = calmSince ? Date.now() - calmSince : 0;
    $('hold').firstElementChild.style.width = `${Math.min(100, (100 * held) / HOLD_MS)}%`;
    if (!celebrating) requestAnimationFrame(draw);
}

let calmSince = null;
const pulses = [];
sdk.on('metrics', (buf) => {
    const m = decodeMetrics(buf);
    // Pulse readings jump around; show the median of the last 5 so the number reads calmly.
    for (const p of m.cardio?.pulseRate ?? []) pulses.push(p.value);
    if (pulses.length) {
        const last = pulses.slice(-5).sort((a, b) => a - b);
        $('pulse').textContent = `❤️ ${last[last.length >> 1].toFixed(0)} bpm`;
    }
    const rate = m.breathing?.rate?.at(-1)?.value;
    if (rate == null || celebrating) return;
    points.push([(Date.now() - t0) / 1000, rate]);
    $('rate').textContent = rate.toFixed(0);
    if (rate > TARGET) calmSince = null;
    else calmSince ??= Date.now();
    if (calmSince && Date.now() - calmSince >= HOLD_MS) celebrate();
});

// Calm reached: show your highest rate and where you got to, then let you go.
function celebrate() {
    const peak = Math.round(Math.max(...points.map((p) => p[1])));
    const last = Math.round(points.at(-1)[1]);
    document.body.classList.add('unlocked');
    $('cue').textContent = '';
    $('unlock').textContent = t.unlocked(peak, last);
    celebrating = true;  // freeze the chart and the message for a moment
    setTimeout(unlock, 3000);
}

let celebrating = false;
let closed = false;
async function unlock() {
    if (closed) return;
    closed = true;
    try { await sdk.stop(); } finally { sdk.destroy(); window.close(); }
}
$('exit').addEventListener('click', unlock);
// Snooze: main.js watches the title, closes this window and brings the break back later.
$('snooze').addEventListener('click', async () => {
    closed = true;
    try { await sdk.stop(); } finally { sdk.destroy(); document.title = 'snooze'; }
});

// Nothing starts until you press Start: time to settle in before the first breath.
$('start').addEventListener('click', () => {
    $('start').hidden = true;
    t0 = Date.now();
    guideStep();
    setInterval(guideStep, PACE_MS);
    requestAnimationFrame(draw);
    sdk.start().catch((err) => { $('hint').textContent = `${t.error}: ${err.message}`; });
});
