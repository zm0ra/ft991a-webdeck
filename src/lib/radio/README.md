# Browser CAT connection and manual PTT

The browser owns one operator-selected Enhanced USB CAT port. The application
starts no local daemon and opens no audio device. Web Serial permission is
requested only from the connection form. There is no automatic port selection
or reconnect. The CP2105 USB filter identifies the dual UART, not the Enhanced
interface. Standard is used for keying and must not be probed for CAT.

On macOS both Apple and Silicon Labs drivers may publish each interface. The
browser chooser owns their display names; Web Serial does not provide the port
path or interface number to the application. Do not infer roles from a suffix.
No setSignals call is used. Opening a port still applies UART/flow settings,
so choosing Enhanced is required before any automatic baud probing.

Automatic detection sends ID queries only on that chosen port, closes each
attempt before another, and requires ID0670. It detects a working baud/flow
profile, not the EX033 menu value or a hardware safety acceptance. Pending open
or cleanup retains ownership; it cannot safely be hidden behind a second open.
Manual UART override is available. Nothing writes EX031 or EX033 automatically.

One scheduler owns serial writes and normal query-response transactions. The
real browser transport leaves at least25ms after each completed write, including
STOP; STOP still takes precedence over queued normal work and guards are checked
after the wait. This is command pacing, not proof that open or RF has succeeded.
Observations are tagged with a unique connection epoch and expire after six
seconds. Unknown stays explicit. FT replies use0/1, distinct from setter2/3.
Undocumented FR is excluded. There are no invented S-meter dBm conversions.
EX entries are read individually; eighteen reviewed display/RX fields allow
strict compare-before-write and explicit readback. Setter echo is not ACK.
No retry, restoration or generic raw-terminal setter is provided.

Manual CAT PTT is a separate operator-initiated commissioning path. It does not
forge an accepted production TX profile, H00/H04, no-rekey proof or measured
cutoff. Each connection requires the UI acknowledgement and a new held intent.
The runtime checks live simplex VFO-A SSB, native VOX OFF, enabled native TOT,
radio microphone routing, power and transmit frequency before each ON.
Release, lifecycle loss and a software deadline request STOP; RX must be read
back. Automatic cancellation applies only to this controller's own intent.
The explicit emergency STOP can request CAT OFF without claiming ownership of
external TX. TX1 and TX2 observations remain distinct.

A browser freeze, process crash or USB loss can prevent software STOP. Native
TOT readback is a setting, not proof that a CAT-keyed RF path has independently
shut down. Hardware acceptance remains unperformed. No automatic test emits RF.
Browser audio, digital-mode TX, MOX, keyer, tuner, retune and VOX setters remain
outside this connection's implemented path.

Live settings and USB identifiers stay in browser memory. The static server
receives no CAT frames, device IDs or radio settings. Unit and browser tests use
synthetic serial streams; actual hardware observations are recorded separately.
