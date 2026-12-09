# Local verification

Install the locked dependencies and build the candidate before running checks. The build generates the modem assets and source archive required by the test and packaging contracts.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm run check
pnpm run test
```

The optional browser suite uses the installed Chrome browser and synthetic fixtures:

```sh
pnpm run test:browser
```

These checks cover application behavior with fakes and fixtures. They do not establish physical radio acceptance. The application does not open radio or media devices during these commands.
