# Browser RX audio

`BrowserAudioController` owns one explicit USB RX capture and one explicit operator output. It does not import CAT/PTT code and never routes a browser microphone to the radio. No media request occurs during construction, component mounting or navigation.

The owner selects named, non-default device IDs from an explicitly refreshed list. `startRx` requires a current gesture, requests `deviceId.exact` with `video:false`, verifies the resulting audio track ID, and confirms `AudioContext.setSinkId` plus `sinkId` before connecting any audible node. No default or first-device fallback exists. An RX input and output sharing a nonempty group ID are rejected to avoid routing radio RX back into its own USB transmit input.

Graph: selected USB input -> analyser -> monitor gain -> selected operator output. `getAnalyser()` returns the live node for a dashboard spectrum, and the snapshot reports its actual sample rate, RMS and peak. Zero samples are valid silence. Volume is a local 0-100% gain, without RF or radio gain changes.

VSQL is a browser-local gain gate after the analyser and volume gain. It never writes CAT/PTT and never gates the PCM subscription used by decoders. FM, FM-N and DATA-FM use 2.4-3.2 kHz noise detection. Every other modulation, including LSB/USB, CW, AM, RTTY, DATA and C4FM, uses 300-2800 Hz level detection. AUTO is available in every mode and learns the appropriate noise ceiling or floor; its threshold slider is ignored. A fresh CAT S0 reading closes the playback gate because a quiet FM band alone can look like a received carrier. Manual threshold 0 leaves playback open; MONITOR forces it open; AUTO mutes the 144.800 MHz APRS playback channel. Hysteresis and a 350 ms hang reduce chatter.

The RX workbench keeps the analyser and PCM decoder tap on the raw source branch. Monitor playback runs through a selectable high-pass/low-pass band, manual 0-200% gain, optional soft limiter, master volume and VSQL. Voice, Weak and Clean presets are starting points for SSB/FM; radio mode and DNR/NB/NOTCH are not changed automatically. This local filtering can improve intelligibility but cannot restore information absent from the radio's USB audio. It does not process TX.

Track mute/ended, context suspension, unexpected sink change and disappearance of a selected device close the capture and graph. Page hide stops RX without automatic restoration. Stop/dispose invalidate pending setup, stop late grants, detach listeners and clear the meter. Fault recovery requires a fresh operator start. Device identities remain in browser memory; this module has no network or persistence calls.

API: `emptyAudioSnapshot`, `BrowserAudioSnapshot`, `AudioDeviceChoice`, `enumerateDevices`, `startRx`, `stopRx`, `setVolume`, `getAnalyser`, `dispose`. `Options.platform` injects synthetic interfaces for focused tests. It does not create a production fake-device mode.

`BrowserAudio.svelte` is injected into the original Settings Audio card using shared `audioController` and `audioState` props. The parent Station should own and dispose that controller. Leaving Settings alone does not stop the shared receiver.

## Permission limitation

Chromium can hide named devices until microphone permission has been granted. The UI asks the operator to grant permission in browser site settings and refresh the list. It never opens a default microphone merely to obtain device names. If exact sink selection is unsupported or rejected, RX remains stopped. Bluetooth/USB reattachment never silently substitutes another endpoint.

## Verification

`pnpm exec vitest run tests/unit/browser-audio.test.ts`: 16 synthetic cases. They cover absence of automatic capture, exact capture constraints, exclusion of default aliases and cameras, rejection of a radio USB loop, exact sink acknowledgement, missing/rejected sink support, substituted inputs, late grants, late sink acknowledgement, gesture requirements, valid zero PCM, monitor volume, teardown, track failure, sink change device disappearance and page hide without automatic restoration. Focused strict TypeScript check passed. No physical microphone, camera, radio, playback device or RF was used for these checks.

Real USB routing, latency, browser permissions and acoustic behaviour still require operator testing. There is no TX audio transport in this module.

## API sources checked 2026-11-30

- Chrome's implementation notes: https://developer.chrome.com/blog/audiocontext-setsinkid
- AudioContext sink selection and permissions: https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/setSinkId
- Exact capture constraints: https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia
- Track identity verification: https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/getSettings

The former WebControl `audio-test.ts` and `audio-mic.ts` were read-only references for graph structure and cleanup. This implementation tightens their optional/ideal device selection to mandatory exact named endpoints.
