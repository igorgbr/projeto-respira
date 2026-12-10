# Respira: breathe to unlock

A tray app for Linux that notices when you have been breathing faster than your own normal while you work, and invites you to a short guided breathing break. The break screen only lets you go once your **live breathing rate** has slowed down (or whenever you press the emergency exit).

Built with the [SmartSpectra SDK](https://smartspectra.presagetech.com/docs/nodejs/) (Node.js / Electron) for the DEV Presage SmartSpectra Challenge.

## How it works

1. Every `SAMPLE_EVERY_MIN` minutes (default 20) the app measures your breathing rate for 45 seconds with the webcam.
2. It keeps the median of your last 30 measurements as **your normal**. Nothing is judged until it has 5 measurements.
3. If a measurement is 25% above your normal, a full-screen break opens: a circle guides you at 6 breaths per minute while the SDK shows your real breathing rate, with your pulse as a companion number.
4. Press **Start** when you're ready. Stay under 10 breaths/min for 15 seconds and the screen unlocks, showing how far you came down.

Small things that make it respectful:

- **Doesn't interrupt calls.** Measurements also use the SDK's talking detection (from the video, no microphone). If you're talking, the result is discarded and the app tries again in 5 minutes.
- **Snooze 10 min** and **Leave now (emergency)** are always on the break screen.
- **Eyes-closed friendly.** A very quiet tone rises as you breathe in and falls as you breathe out (Web Audio, can be muted).
- **Live framing tips.** While measuring, a small camera window shows tips like "move the camera back: your chest must be visible", and stops early if framing stays bad, so no credits are wasted.

The tray menu also has **Breathe now**, **Measure now**, **Pause measurements**, **Delete my history** and **Quit**.

## Requirements

- Linux x64 with glibc 2.35+ (tested on Fedora 45 KDE), Node.js 22.12+
- A webcam giving at least 25 fps (30 recommended). If you use a phone through OBS's virtual camera, set OBS to 1280x720 at 30 fps.
- A SmartSpectra API key from <https://physiology.presagetech.com/>

## Run

```bash
cp .env.example .env   # then paste your key into .env
npm install
npm start
```

`.env` is git-ignored. Set `SAMPLE_EVERY_MIN=1` there for a quick demo.

**Wayland note:** while measuring, a small camera window shows live framing tips. Wayland doesn't let apps place their own windows, so on KDE Plasma the app loads a tiny KWin script (`kwin-corner.js`, over D-Bus) that puts it next to the clock, and unloads it on quit. On other desktops it opens wherever the desktop places it.

## Consent and Data

- **Asked first.** On first launch a dialog explains everything below. The camera never turns on before you agree.
- **Never hidden.** Every measurement shows a desktop notification and the tray icon blinks red while the camera is on. (KDE's Do Not Disturb hides notifications, so the blinking icon is the signal you always get.)
- **No microphone.** Talking is detected from mouth movement in the video; the app never asks for audio.
- **Video stays on your computer.** The SmartSpectra SDK computes all metrics on-device; frames are never uploaded. Network use is limited to the SDK checking the API key/subscription and downloading its own encrypted ML models when needed; none of your data is sent.
- **Telemetry off.** The SDK's optional telemetry (session summaries, readiness reports) is disabled with `enableTelemetry: false`. See [SDK Telemetry & Privacy](https://smartspectra.presagetech.com/docs/telemetry-and-privacy/).
- **What is stored.** Only your breathing rates (numbers, no images), in `~/.config/respira/history.json`, plus the date you accepted in `consent.json`. **Delete my history** in the tray menu erases the rates; delete the folder to reset everything.
- **You are in control.** Pause measurements or quit at any time from the tray. The break screen always has an emergency exit.
- **Not medical.** Respira is a wellbeing reminder. It does not diagnose, treat or make any health decision, and SDK metrics are not FDA-cleared.

## License

GPL-3.0-or-later for this app's code. The SmartSpectra SDK is proprietary to Presage Technologies and is used under its [Terms of Service](https://physiology.presagetech.com/tos).
