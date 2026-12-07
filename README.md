# GHTraining for GHWT:DE

![GHTraining dashboard showing Up Next target pass, Just Played telemetry, D-Level Climb chart, Session Stats, and D-Level Playlists](assets/preview.png)

A local-first training companion, Staycation44 Fretwork D-Level tracker, and Remote Play controller for **Guitar Hero World Tour: Definitive Edition**.

## Quick Start
1. Install 32-bit **Ultimate ASI Loader** (`dinput8.dll`) in your GHWT:DE root folder.
2. Download the release archive from **[Nexus Mods](https://www.nexusmods.com/guitarheroworldtour/mods/3158)** and extract it into your **GHWT:DE root folder** (next to `GHWT_Definitive.exe`).
3. Launch GHWT:DE and open **`http://localhost:8765`** in your browser (or `http://<your-PC-LAN-IP>:8765` from a phone on the same Wi-Fi).
4. **Disable Update Checks (Strict 100% Offline Mode):** Set `CheckForUpdates=0` under `[Updates]` in `GHTrainingSubmitter.ini`.

## Highlights
- **100% Local-First:** Embedded HTTP server inside `GHTrainingSubmitter.asi` (`http://localhost:8765`, plus LAN/phone access). Zero Python or Node install required.
- **Staycation44 Fretwork v3 D-Level:** Real-time D-Level calculation, interactive climb chart with range scrubber, and `Below Expected`, `Next Up`, `Stretch`, and `Step Up` playlists.
- **Custom Song D-Scores:** Computes exact Fretwork v3 D-Scores locally for installed GHWT:DE mods (`.pak.xen`/`.mid.qb.xen`) and Clone Hero songs (`notes.chart`/`notes.mid`).
- **Remote Play:** Launch official songs, native GHWT:DE mods, and Clone Hero customs directly from your browser or phone.
- **Data Portability:** One-time `.sav` baseline import, CSV/JSON export, and optional BYOK Gemini AI Coach.

## Repository Layout
- `frontend/` — Svelte 5 + Vite web app source
- `data/` — Official GH1–GHWoR / Band Hero Fretwork v3 song catalog (`songs.json`) and base GHWT song keys
- `mod/` — C++ source for `GHTrainingSubmitter.asi` and QScript source for `GHTrainingLogger.qb.xen`
- `docs/` — Pre-built static web assets served via GitHub Pages (`https://rolandostar.github.io/ghtraining/`, branch `main` / `/docs`)

## Building the `.asi` (MinGW 32-bit)
```bash
i686-w64-mingw32-g++ -std=c++17 -shared -O2 -s -static -static-libgcc -static-libstdc++ \
  -o GHTrainingSubmitter.asi mod/GHTrainingSubmitter_asi.cpp \
  -lws2_32 -lwinhttp -lshell32 -lole32 -Wl,--kill-at
```

## Credits
- **Staycation44** — [Fretwork](https://github.com/Staycation44/fretwork) (MIT) and [D-Level Tracker](https://github.com/Staycation44/d-level-tracker) methodology
- **GHWT:DE Development Team** — Guitar Hero World Tour: Definitive Edition
- **Guitar Hero SDK (NodeROQ)** — QScript compiler tooling
