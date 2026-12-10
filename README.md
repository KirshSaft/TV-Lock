# TV-Lock

Offline 4-digit PIN parental lock for Samsung Tizen Smart TVs.

Lock individual apps (Samsung Store and sideloaded), **Live TV**, **HDMI inputs**, or **all apps at once**. TV-Lock needs no root or external servers and uses Samsung's native **123 number bar** for PIN entry.

![TV-Lock Lock Screen](docs/screenshot-lock.png)
![TV-Lock Settings](docs/screenshot-settings.png)
![TV-Lock App Selection](docs/screenshot-apps.png)

## Features

- **Per-app, Live TV & HDMI PIN protection:** Everything starts unlocked (`FREE`). In Settings, lock individual apps, **Live TV** (tuner), or **HDMI inputs** separately, or toggle **Lock All Apps**. Samsung's built-in Apps Store is recognized so it does not trigger a false Live TV lock.
- **App discovery:** Detects installed Samsung Store and sideloaded apps (including two-stage debugger apps such as TizenTube and TizenBrew) and hides system apps like e-Manual and Device Care.
- **Native Samsung 123 number bar:** Opens Samsung's bottom `123` number bar for PIN entry and closes it after you unlock. Works with slim Samsung Smart Remotes that lack physical number keys.
- **Standby & boot re-lock:** Re-arms your locks after standby or power off.
- **Parent Mode:** Pause all locks in Settings until the next standby.
- **Brute-force protection:** Allows 5 attempts before exponential cooldown (30 s to 5 min) and stores the PIN with salted PBKDF2-SHA256.
- **Bilingual UI:** Switch between English (default) and German (`Deutsch`) in Settings.
- **Local & offline:** Makes no internet requests and collects no telemetry. The background guard service binds to `127.0.0.1:8145`.

## Tested On

- Samsung Q800T (`GQ65Q800TGTXZG`, Tizen `5.5`, Node `v4.4.3`)
- Requires Samsung Tizen TV `3.0` or newer (no root, standard Public certificate).

## Installation

### Via Apps2Samsung / TV-Store (Recommended)
1. Download `TV-Lock.wgt` from [Releases](https://github.com/KirshSaft/TV-Lock/releases), or install it from [Apps2Samsung](https://github.com/Apps2Samsung/tizen-community-packages) once available.
2. Sideload `TV-Lock.wgt` onto your Samsung TV with **Apps2Samsung** or **TV-Store**.
3. Open **TV-Lock** from your TV's **Apps** menu, set your 4-digit PIN, and choose which apps (or Live TV) to lock.

> **Tip:** If you enabled Samsung's built-in app lock, turn it off for apps you protect in TV-Lock to avoid entering two PINs.

## Build & Local Testing (PC)

Requires Node.js (zero npm dependencies):

```bash
# Run ES5 / Tizen Node v4.4.3 checks + simulated TV lifecycle tests
npm test

# Build dist/TV-Lock.wgt
npm run build

# Interactive PC browser preview (arrow keys, 0-9, Enter, Esc)
npm run preview
```

## License

[MIT License](LICENSE).
