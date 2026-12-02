# YouTube Auto Resume

[![CI](https://github.com/ArghaG0/YT-Auto-Resume/actions/workflows/ci.yml/badge.svg)](https://github.com/ArghaG0/YT-Auto-Resume/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-1.0.1-blue.svg)](https://github.com/ArghaG0/YT-Auto-Resume/releases)
[![Manifest V3](https://img.shields.io/badge/manifest-v3-green.svg)](https://developer.chrome.com/docs/extensions/mv3/intro/)

A lightweight, privacy-first **Manifest V3** browser extension designed for uninterrupted YouTube playback:
1. **Auto-resumes playback** when paused by inactivity interruptions (*"Video paused. Continue watching?"*).
2. **MV3 Ad Blocking** combining declarative cosmetic CSS hiding, scoped `declarativeNetRequest` ad/beacon filtering, fail-closed compatibility rollback, and optional opt-in in-stream mitigation without any Auto Skip button clicking.

Normal user pauses (spacebar, click, media keys) are always respected. Distributed directly via **GitHub Releases** for Chromium-based browsers (Chrome, Edge, Brave, Opera, Vivaldi).

---

## Features

- **Inactivity Prompt Auto-Resume:** Automatically confirms YouTube's inactivity confirmation modal across all interface languages (English, Spanish, German, Japanese, Hindi, French, etc.) via deep Shadow DOM traversal (`<ytd-popup-container yt-confirm-dialog-renderer>`).
- **Zero-Overhead Scoped Observation:** Monitors `<ytd-popup-container>` and `#movie_player` class attributes cleanly with automatic SPA navigation recovery and detached-node self-healing.
- **Minimized Window Resilience:** Features a bounded debounce engine (200ms ceiling) that counteracts Chromium's background timer clamping ($\ge 1,000\text{ ms}$) when windows are minimized or occluded on Windows.
- **Two-Phase Playback Verification:** Separates button click dispatch from playback verification, confirming actual resumption within 1,500ms before marking actions completed.
- **Declarative MV3 Ad Blocking & Compatibility Guard:** Uses static `declarativeNetRequest` rules (`src/rules/ad-blocking-rules.json`) for verifiable ad/beacon hosts, declarative cosmetic CSS (`cosmetic-filters.css`) for off-player banners/promoted cards, a fail-closed Compatibility Manager circuit breaker for playback/anti-adblock errors, and optional opt-in muted speed-up for unblocked in-stream ads (zero Skip Ad clicking; server-stitched SSAI video segments cannot be stripped at the network layer).
- **Comprehensive Local Diagnostics & Filtering:** Captures diagnostic events in a local FIFO ring buffer with category filters (`All`, `Auto Resume`, `Ad Blocking`, `Compatibility`).
- **Independent Feature & Sub-Toggles:** Independent controls for Auto Resume, Ad Blocking, Network Filtering (DNR), Cosmetic Filtering, and experimental In-Stream Mitigation.
- **100% Private & Local:** Zero analytics, telemetry, or external network requests. Settings and bounded diagnostics remain strictly on your local machine.

---

## Installation Guide (Chromium Browsers)

Because this extension is open-source and distributed via GitHub Releases (not the Chrome Web Store), install it using Chromium's native **Developer Mode**:

### Step 1: Download & Extract
1. Go to the [Releases](https://github.com/ArghaG0/YT-Auto-Resume/releases) page.
2. Under **Assets**, download **`youtube-auto-resume-v1.0.1.zip`** (ensure you download this packaged asset, not the generic "Source code" zip).
3. Extract the ZIP file to a permanent folder on your drive (e.g., `Documents/BrowserExtensions/YouTubeAutoResume`).

### Step 2: Load into Browser
1. In Google Chrome, Microsoft Edge, or Brave, open the extensions management page:
   - **Chrome:** `chrome://extensions`
   - **Edge:** `edge://extensions`
   - **Brave:** `brave://extensions`
2. Enable the **Developer mode** toggle switch (usually located in the top-right corner).
3. Click the **Load unpacked** button (top-left).
4. Select the extracted folder (the directory containing `manifest.json`).
5. The extension icon will appear in your toolbar. Pin it for quick access!

---

## How to Update

To update to a newer release:
1. Download the new release ZIP from GitHub.
2. Extract the files and replace the contents of your existing extension folder.
3. Open `chrome://extensions` and click the **Reload** (circular arrow) icon on the YouTube Auto Resume card.

---

## Background Playback Tips

Chromium browsers include memory-saving features that can freeze inactive background tabs. If you frequently listen to music in minimized or background tabs, configure this one-time setting:

- **Microsoft Edge (Sleeping Tabs):** Go to `edge://settings/system` ➔ Under *Never put these sites to sleep*, add `youtube.com`.
- **Google Chrome (Memory Saver):** Go to `chrome://settings/performance` ➔ Under *Always keep these sites active*, add `youtube.com`.

---

## Permissions Explained

YouTube Auto Resume requests the absolute minimum permissions required:

| Permission | Purpose |
| :--- | :--- |
| `storage` | Stores your enable/disable preferences and local diagnostic logs locally in `chrome.storage.local`. |
| `activeTab` | Allows the toolbar popup to detect whether the current tab is `youtube.com` to display live status. |
| `declarativeNetRequest` | Enforces scoped static network rules blocking verifiable ad-serving and telemetry endpoints without modifying video streams. |
| `*://*.youtube.com/*` | Injects the content script and off-player cosmetic CSS on YouTube pages. |

---

## Development & Testing

For developers who want to contribute or modify the extension:

```bash
# Clone the repository
git clone https://github.com/ArghaG0/YT-Auto-Resume.git
cd YT-Auto-Resume

# Install dependencies
npm install

# Run bundling with esbuild
npm run build

# Run Vitest unit & fixture test suites
npm test

# Run ESLint static analysis
npm run lint

# Package clean production release ZIP
npm run package
```
