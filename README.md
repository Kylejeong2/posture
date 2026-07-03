# PostureCheck

A macOS menu-corner app that watches your webcam, and when you slouch it locks your keyboard and puts a full-screen popup on your screen until you sit up straight again.

## How it works

- A small always-on-top widget in the bottom-right corner shows your camera feed and live posture status. Drag it anywhere by its header.
- Pose detection runs locally via MediaPipe PoseLandmarker (no video ever leaves your machine; the model and wasm are fetched from Google's CDN on first load).
- **Calibrate first**: sit up straight and click Calibrate. All thresholds are relative to that baseline.
- Detection signals: head dropping toward shoulders (slouch), shoulders growing in frame (leaning into the screen), and shoulder tilt.
- Bad posture sustained for **5s** → full-screen overlay + keyboard locked. Good posture for **2s** → released.
- Keyboard blocking is done by a tiny Swift helper (`native/keyblocker.swift`) using a CGEventTap.

## Safety design

The failure mode to avoid is being locked out of your own keyboard:

- **Fail-open**: the event tap dies with the app. Crash or force-quit always returns the keyboard.
- **Mouse is never blocked**, and the overlay has a "Snooze 60s" button.
- **120s backstop**: a single lock never lasts more than 2 minutes; it auto-releases into a snooze.
- **No person in frame / camera stalls** → immediately unlocked.

## Running

```sh
pnpm install
pnpm dev
```

`pnpm dev` compiles the Swift helper automatically (needs Xcode Command Line Tools).

### Permissions

- **Camera** — prompted on first launch.
- **Accessibility** — required for keyboard blocking. The helper prompts on first lock attempt; grant it in System Settings → Privacy & Security → Accessibility. In dev, the permission is attributed to the terminal you launched from (e.g. Terminal/iTerm/VS Code). Without it, the overlay still works; only key blocking is skipped.

## Tuning

Thresholds live in:

- `src/renderer/src/widget/usePostureDetection.ts` — slouch/lean/tilt sensitivity
- `src/main/state.ts` — trigger/release/snooze timings
