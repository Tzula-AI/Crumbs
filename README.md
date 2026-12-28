# Crumbs

Save what you see, hear or copy on your computer and find it again. Runs on Mac, Windows and Linux (X11).

Downloads are on the [releases page](https://github.com/Tzula-AI/crumbs/releases).

- Press Ctrl+Shift+1 (⇧⌘1 on a Mac), or click the floating button, then point and click to save the part under the pointer, or drag to save an area.
- Drop files, pictures, text and links on the floating button or into the window, or paste them.

| In the overlay | Does |
|---|---|
| Scroll, or ↑ ↓ | Bigger or smaller part |
| Shift-click | Add to the same save |
| Space | Window |
| F | Whole screen |
| S | Scrolling page, with the browser extension |
| V | Video |
| A | Sound |
| D | The song playing |
| C | Colour; drag for a palette |
| T | Text |
| E | Freeze the screen |
| R | Same area again |
| Z | Undo the last save |
| ? | Show or hide the letters |
| Esc | Leave |

- After a save, type a note or press Tab for a board. Shift+Tab goes to the lock: a private save is never sent to AI. The same shortcut stops a recording.
- Alt+Shift+F (⌥⇧F) searches from anywhere.
- Search by words, meaning, type or colour. Press Return to ask a question.
- Drag across empty space to select several things, Shift-click to pick them one by one, ⌘A or Ctrl+A for all. Hold Shift to start dragging on a picture.
- Arrange anything on a board and export it as a picture.

Everything is stored in `~/.config/Crumbs/library` on Linux, `~/Library/Application Support/Crumbs/library` on a Mac and `%APPDATA%\Crumbs\library` on Windows. When AI is on, saved pictures and text are sent to the server in Settings to write titles, tags and summaries.

## Develop

```
npm ci
npm rebuild electron --ignore-scripts=false
npm run dev
npm test
npm run test:app
npm run mac
npm run linux
npm run windows
npm run check
npm run hooks
```

`npm run hooks` turns on the Git hooks once per clone. A commit then needs clean source, types and no unused code; a push also needs passing tests, a build and safe packages. The same checks run in CI.

The rules:

- No code comments, and no file over 800 lines of code.
- `src/renderer`, `src/preload`, `src/main/engine`, `src/bridge` and `extension` import only what `scripts/check-source.mjs` allows, so the engine never needs Electron and pages never reach Node.
- No unused code, import cycles or newly copied code.
- Tests are not switched off, and removing one needs a `Tests-removed: reason` line in the commit message.
- Database migrations that people already ran never change.
- New packages have one exact version, at least 7 days old, with a known licence and no install script.

`npm run linux` makes `dist/linux-unpacked` and a `.tar.gz` of it. `scripts/install-linux.sh` installs that folder in `~/.local/share/crumbs/app` with a menu entry, without root. It replaces an older version and leaves the library alone. Crumbs relies on unprivileged user namespaces for its sandbox, which Arch and Manjaro allow.

`npm run windows` builds the Windows installer, on Linux with Docker or Wine. `node e2e/windows.mjs` checks it on Windows.

`npm run mac` builds the Mac apps on Linux or macOS. Signing on Linux needs [rcodesign](https://github.com/indygreg/apple-platform-rs/releases).

Arc UI components in `src/renderer/src/components/arc` are MIT licensed copies, added with `node scripts/vendor-arc.mjs <name>`.
