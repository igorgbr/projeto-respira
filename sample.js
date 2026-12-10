'use strict';

// Hidden page: measure breathing for a few seconds, then report the median rate via the title.
const { SmartSpectraSDK } = require('@smartspectra/node-sdk/renderer');
const { decodeMetrics } = require('@smartspectra/node-sdk/messages');

const params = new URLSearchParams(location.search);
const rates = [];

const sdk = new SmartSpectraSDK({ apiKey: params.get('key'), enableTelemetry: false });
sdk.on('metrics', (buf) => {
    const rate = decodeMetrics(buf).breathing?.rate?.at(-1)?.value;
    if (rate != null) rates.push(rate);
});

let done = false;
async function finish() {
    if (done) return;
    done = true;
    try { await sdk.stop(); } catch { /* already stopped */ }
    sdk.destroy();
    rates.sort((a, b) => a - b);
    // An empty result (no face, bad light) is simply skipped by the main process.
    document.title = `result:${rates.length ? rates[rates.length >> 1] : ''}`;
}
sdk.on('error', finish);
sdk.start().then(() => setTimeout(finish, Number(params.get('seconds')) * 1000), finish);
