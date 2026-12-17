# runallx

Run multiple `package.json` scripts in parallel inside a zero-dependency split-pane terminal UI (TUI), with per-task tabs, smooth scrolling, and instant mouse copy.

## Features

- **Zero runtime dependencies**: Built purely with Node.js standard libraries (`>= 14`).
- **Split-pane TUI**: Task list sidebar with live status badges, unread counters, and error indicators on the left; isolated colorized log viewer on the right.
- **Cross-platform**: Supports macOS, Linux, and Windows (Windows Terminal, PowerShell, and legacy `conhost` with automatic ASCII fallback).
- **Smooth scrolling & integrated scrollbar**: 60fps synchronized rendering, adaptive wheel speed, interactive border scrollbar with drag support, and smooth step/page keyboard scrolling.
- **Direct mouse copy**: Drag to select text directly in the log pane and copy to clipboard on release (double-click copies a full line), or press `v` for a borderless native selection view.
- **Bilingual UI (EN / ZH)**: Automatically detects system locale and supports live `l` key switching.
- **Plain stream fallback**: Automatically falls back to prefixed plain-text output in non-TTY / CI environments or with `--plain`.

## Install

```sh
npm i -g runallx
```

To upgrade an existing global installation to the latest version:

```sh
npm i -g runallx@latest
```

## Example

```json
{
  "scripts": {
    "dev-api": "cross-env NODE_ENV=development nodemon --exec ts-node src/api.ts",
    "dev-tcp": "cross-env NODE_ENV=development nodemon --exec ts-node src/tcp.ts"
  }
}
```

Run multiple scripts concurrently:

```sh
runallx yarn dev-api dev-tcp
runallx pnpm dev-api dev-tcp
runallx npm dev-api dev-tcp
```

## CLI Options

| Option | Description |
| --- | --- |
| `--plain`, `--no-tui` | Disable TUI and use plain prefixed stream output (auto-enabled in non-TTY) |
| `--tui` | Force TUI mode |
| `--restart`, `--auto-restart` | Automatically restart exited tasks after 1.5s (disabled by default) |
| `--lang <en\|zh>` | Set interface language (defaults to system locale) |
| `-v`, `--version` | Print installed version |
| `-h`, `--help` | Show help message |

## TUI Shortcuts

| Key | Action |
| --- | --- |
| `↑` / `↓`, `j` / `k`, `Tab`, `0-9` | Switch task tab (`0` is the combined `All` view) |
| `u` / `d` | Smooth step scroll logs (3 lines) |
| `Ctrl+U` / `Ctrl+D`, `PgUp` / `PgDn` | Smooth half-page / full-page scroll |
| `g` / `G` / `f` | Jump to top / jump to bottom and follow tail |
| `v` / `m` | Toggle borderless select mode (press `v` or `Esc` to return) |
| `y` / `Y` | Copy selection or visible screen / copy all logs in current tab |
| `r` / `R` | Restart current task / restart all tasks |
| `x` | Stop or start current task |
| `c` | Clear current tab logs |
| `l` | Toggle English / Chinese UI |
| `q` / `Ctrl+C` | Stop all child processes and exit |

**Mouse controls**:
- Drag on the right log pane to select text and auto-copy on release (double-click to copy the whole line).
- Scroll wheel over the log pane to scroll smoothly (speed adapts to wheel velocity); scroll over the sidebar to switch tabs.
- Click tabs in the sidebar to switch views; click or drag the right-edge scrollbar to jump.

## Local Development Link & Restore

Link your local working copy globally for testing:

```sh
npm link --force
```

Unlink and restore the published npm release:

```sh
npm unlink -g runallx
npm i -g runallx@latest
```

## Automated Release (GitHub Actions)

This repository includes workflows under `.github/workflows/`:

- `ci.yml`: Runs syntax and CLI checks across Ubuntu & Windows on Node 18, 20, and 22.
- `release.yml`: Publishes to npmjs via **OIDC Trusted Publishing** with provenance whenever a GitHub Release is published.

To enable one-click releases on npmjs:
1. Open your package settings on npmjs.com and go to **Trusted Publishers**.
2. Add **GitHub Actions** with your repository owner, repository name, and workflow filename `release.yml`.
3. Bump `"version"` in `package.json`, push to `main`, and publish a GitHub Release with tag `v<version>`.
