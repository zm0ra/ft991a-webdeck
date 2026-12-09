# FT-991A WebDeck

Operate a Yaesu FT-991A from a browser. WebDeck connects to the radio over USB for CAT and audio. It includes a memory editor, a local logbook, digital mode tools and an SWR map.

## Run with Docker Compose

```sh
docker compose up --build
```

Open <http://localhost:8080> in Chrome or Edge on the computer connected to the radio. Docker serves the app. The browser handles the USB connection.

WebDeck has been tested in Chrome on Linux and macOS. Automated Chrome tests also cover the Windows CAT connection flow with a simulated serial port.

For access from another computer, serve WebDeck through an HTTPS reverse proxy. The default Compose configuration exposes port 8080 only on the Docker host's loopback interface.

## Install as a PWA

Open WebDeck on `localhost` or over HTTPS and choose **Install** from the browser menu, if offered. The installed app opens in its own window. It still needs access to the WebDeck server, and radio control still requires USB and browser permission.

## Development

Use Node.js 22.17 or newer, pnpm 9.12.0, Python 3, Go 1.26.2 and Zig 0.16.0.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm run dev
```

The build produces the Go and Zig WebAssembly modules. Run `pnpm run check` and `pnpm run test` after building. `pnpm run test:browser` uses installed Chrome and test fixtures. Hardware acceptance is pending.

## License

[GPL-3.0-only](LICENSE). See [NOTICE](NOTICE) for third-party attribution.
