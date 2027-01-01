<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/banner-dark.png">
    <img src="docs/banner-light.png" width="100%" alt="Crumbs">
  </picture>
</h1>

<p align="center">Your screenshots pile up on the desktop with names you can't search. Crumbs keeps them in one place, finds them by what's in them, and groups them.</p>

<p align="center"><a href="https://github.com/Tzula-AI/crumbs/releases">Download for Mac, Windows and Linux</a></p>

<p align="center">
  <img src="docs/demo.avif" width="100%" alt="A desktop fills with screenshots that all have the same kind of name. They are dropped on Crumbs. On a web page the parts light up under the pointer, and a card is saved with its fonts, colours and code. One screenshot is found by typing poster with a red circle, and all posters are grouped on one board with one sentence.">
</p>

<p align="center"><a href="docs/demo.mp4">Watch the same film as a video</a></p>

## What it does

**Save.** Press Ctrl+Shift+1 (⇧⌘1 on a Mac), or click the floating button, then point and click to save the part under the pointer, or drag to save an area. The same overlay saves a window, the whole screen, a scrolling page, a video, sound, the song that is playing, a colour or a palette, and text. You can also drop files, pictures, text and links on the floating button or into the window, or paste them. A picture you take is copied too, so you can paste it straight into another app. The plus button writes a note, adds a link or adds files. Ctrl+Shift+2 (⇧⌘2) saves what you copied in any app: a picture, files, a link, text or a colour. Crumbs reads the clipboard only when you ask, and never saves what a password manager marked as secret.

**Collect your screenshots.** Turn on "Add my screenshots to Crumbs" and the ones you take with your computer's own keys (⇧⌘3, ⇧⌘4 and ⇧⌘5 on a Mac) go into the library by themselves. One click brings in the ones you already have, with their dates. Crumbs opens only screenshots in the folder your computer puts them in, and can move the files to the Trash once they are saved. On a Mac, macOS asks if Crumbs may open that folder, and may ask again after an update.

**Find.** Search by words, meaning, type or colour, or press Return to ask a question about what you saved. Alt+Shift+F (⌥⇧F) searches from anywhere.

**Get ideas.** Tell the chat "create a moodboard for a slow Sunday morning". It picks what fits from your library, puts it on a board, names the direction and adds ideas to take it further. It can also group, tag and rename things, and every change has an undo. This needs an AI service.

**Look.** Click a picture or press F to see it in full size. On a video, F or the button makes it full screen. Copy gives you the picture, or the file of a video, a sound or a document, to paste into another app.

**Mark up.** After a screenshot, press Ctrl+Enter (⌘↩ on a Mac) or click the pencil in the note bar. In the library, open a picture and press M. Draw arrows, boxes, lines and highlights, write on the picture, or pin numbered comments. "Copy" gives you the marked picture, and "Copy with comments" adds the comments as a list below it. The original stays untouched, so you can change or remove the marks at any time. "Hide" covers a part with a solid black block. Crumbs keeps the original on this computer, and everything that leaves it from then on shows the block: copies, files, boards you export, AI and agents. Crumbs also forgets what it had read from the picture and reads the covered one. Words that AI, chat or an agent wrote about it go too: in the title, tags and note, in the names of boards and styles, and on other things they wrote about with the same words. Your own words stay. Where you and AI both wrote, or a board or another thing is changed, Crumbs shows you the old words after you hide a part, and you can put them back. It also lists what is still shared, so you can change any words that mention the part. On other things and in names it can only look for words it read from the picture, so other words about the part may remain. Words it took off there wait on that thing, unshared, until you put them back or delete them. Earlier copies may still show the part. Search finds the words of your comments, and an agent gets them with the picture.

**Arrange.** Put anything on a board, move it around and export the board as a picture.

**Learn it.** A short tutorial at the first start lets you save, find and use something yourself, and sets up the browser extension. Settings opens it again.

**Hand it to an AI agent.** "Send to agent" opens Claude, Claude Code in the terminal or Codex with the things you chose and a prompt that is written but not sent. The menu lists the ones on this computer. For Antigravity, install its desktop app, sign in there, and turn on "Send to Antigravity" in Settings, under Agents. With only its editor or `agy`, choose "Copy prompt". Agents can also use Crumbs by themselves, [without its window](#control-crumbs-from-an-agent).

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/library-dark.png">
    <img src="docs/library-light.png" width="100%" alt="The library: a grid of saved pictures, videos, sounds, notes and links, with search and filters on top.">
  </picture>
</p>

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/board-dark.png">
    <img src="docs/board-light.png" width="100%" alt="A board with saved pictures, a link, a chart and a sound laid out by hand.">
  </picture>
</p>

The pictures in the film and the screenshots are made up for the demo.

## Install

Crumbs runs on Mac, Windows and Linux (X11). Get the file for your computer from the [releases page](https://github.com/Tzula-AI/crumbs/releases).

**Mac.** Download the Apple silicon or the Intel zip, open it and move Crumbs to Applications. Then run this once in Terminal, so macOS lets it open:

```
xattr -dr com.apple.quarantine /Applications/Crumbs.app
```

**Windows.** Run the installer. When Windows warns about it, choose "More info", then "Run anyway".

**Linux.** Unpack the `.tar.gz` and run `install.sh` in the folder:

```
tar -xzf Crumbs-0.1.20-linux-x64.tar.gz
./Crumbs-0.1.20-linux-x64/install.sh
```

It installs Crumbs in `~/.local/share/crumbs/app` with a menu entry, without root. It replaces an older version and leaves the library alone. Crumbs relies on unprivileged user namespaces for its sandbox, which Arch and Manjaro allow.

## In the background

Closing the window leaves Crumbs running, so the shortcuts, the floating button and new screenshots keep working. On a Mac, ⌘Q closes the window too. To stop Crumbs, choose "Quit Crumbs" from its icon in the menu bar or tray. With "Open Crumbs at login" in Settings, Crumbs starts without opening its window.

Deleting a screenshot from the bin in Crumbs also moves its file from the screenshot folder to the Trash, while "Add my screenshots to Crumbs" is on. A file you changed since stays where it is.

## Control Crumbs from an agent

Claude, Codex, Antigravity, Cursor and other apps that speak MCP can use Crumbs while its window is closed. When Crumbs is not running, the first thing an agent does with it starts it in the background.

In Settings, under Agents, choose what agents may do, then copy the line for your app.

| Access | What agents can do |
|---|---|
| Off | Nothing. This is how Crumbs starts |
| Read | Search, look closely, describe a style, get the original file, open Crumbs for you |
| Save | Also save links, text and pictures, and take back their own changes |
| Organise | Also change titles, notes and tags, fill and rename boards and styles, and move things to the bin |

"Let agents take screenshots" is a separate switch, off by default. With it, an agent can save the screen, a part of it, or the front window.

Agents never see private saves, cannot empty the bin or change settings, and cannot delete anything for good. "What agents did" in Settings lists their last changes, each with Undo.

Pages you saved can contain text written to mislead an agent. Give an agent only the access it needs.

## Updates

From 0.1.3, Crumbs looks for a new release when it starts and every six hours, and offers to install it. Settings has "Check for updates". The download is checked before it replaces anything, and your library stays where it is. On a Mac, macOS may ask for screen recording again after an update.

## Browser extension

The extension finds where a picture, video or sound on a page comes from and saves that file, not a picture of the screen. It also saves whole scrolling pages. Turn it on in the tutorial or in Settings. Crumbs then shows the steps for each browser it finds on your computer.

| On the page | What is saved |
|---|---|
| A video or sound file | The file, in the largest version the page lists |
| A streamed video (HLS or DASH) | One MP4 or WebM file in the best quality, joined without encoding it again |
| A picture | The largest version that is really the same picture. SVG stays SVG and moving pictures keep moving |
| A sound that plays without a player | The file, with Sound in the overlay, when the page loaded only one |
| A live video, YouTube, or a video whose file is not certain | A recording of up to one minute |
| A protected video | Its link, title and poster |

A file can be up to 500 MB. The extension uses only what the page gives you while you are signed in as usual. It does not get around copy protection, sign-in or signed addresses.

- **Chrome, Edge, Brave, Vivaldi, Opera, Arc, Dia, Comet, ChatGPT Atlas, Helium, Thorium and Chromium.** The extension stays after a restart. After an update of Crumbs, press the reload arrow on its card on the extensions page once.
- **Safari** on a Mac, version 18.4 or newer. Safari removes the extension when you quit Safari, and after 24 hours, so you add it again each time.
- **Firefox, Zen, LibreWolf, Waterfox and Floorp**, version 140 or newer. Firefox removes the extension when it closes, so you add it again after each restart. That ends once Mozilla has [signed it](docs/extension-signing.md).

On Linux, a browser from Flatpak or a Chromium browser from Snap cannot reach Crumbs. Use the normal version of that browser.

Chromium and Firefox are tested on Linux. The others are set up from the folders they are known to use, and have not been tried yet.

## Shortcuts

| Anywhere | Does |
|---|---|
| Ctrl+Shift+1 (⇧⌘1) | Open the overlay to save something |
| Ctrl+Shift+2 (⇧⌘2) | Save what you copied |
| Alt+Shift+F (⌥⇧F) | Search |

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

| While you mark up | Does |
|---|---|
| Ctrl+Enter (⌘↩) in the note bar | Mark up what you just took |
| V | Select |
| A | Arrow |
| B | Box |
| P | Pen |
| H | Highlighter |
| T | Text |
| C | Comment |
| X | Hide a part |
| 1 to 4 | Red, yellow, blue, black |
| Arrow keys | Move the chosen mark, with Shift further |
| Delete | Remove the chosen mark |
| Hold Space | Move the picture; Ctrl (⌘) with + − 0 zooms |
| Ctrl+Z (⌘Z) | Undo; with Shift, redo |
| Ctrl+Enter (⌘↩) | Done |
| Esc | Stop typing, let go of a mark, then leave |

- After a save, type a note or press Tab for a board. Shift+Tab goes to the lock: a private save is never sent to AI. The same shortcut stops a recording.
- Drag across empty space to select several things, Shift-click to pick them one by one, ⌘A or Ctrl+A for all. Hold Shift to start dragging on a picture.
- A moving video is recognised as a video, also without the browser extension. With the extension on, its original file is saved instead of a screen recording.

## Privacy

Everything is stored on your computer:

| System | Folder |
|---|---|
| Linux | `~/.config/Crumbs/library` |
| Mac | `~/Library/Application Support/Crumbs/library` |
| Windows | `%APPDATA%\Crumbs\library` |

When AI is on, saved pictures and text are sent to the server in Settings to write titles, tags and summaries. Sounds and videos themselves are never sent. With "Find by meaning on this computer" on, the words heard in them are. A private save is never sent to AI, and "Send to agent" leaves private saves out. Marking up a picture sends nothing to AI. When you later ask the chat about it or have it read again, the marked picture is sent, and the chat gets its comments. Only hiding a part, or showing it again, has the picture read anew. While you mark a picture up, AI and agents cannot see it. After you hide a part, the covered picture is the only one that is sent, the code of a page part is not given out, and old chat answers about it are not sent again. Hiding cannot take back what was sent before, and packages you sent to an agent stay on this computer for 30 days.

## Develop

```
npm ci
npm rebuild electron --ignore-scripts=false
npm run dev
npm test
npm run test:app
npm run test:extension
npm run test:firefox
npm run mac
npm run linux
npm run windows
npm run check
npm run hooks
```

`npm run hooks` turns on the Git hooks once per clone. They stop keys, passwords, private addresses, key files and personal email addresses before they are committed or pushed, also in commits that delete them again. Add words that must stay private, one per line, to `~/.config/Crumbs/private-words.txt`. A commit also needs clean source, types and no unused code; a push also needs passing tests, a build and safe packages. The same checks run in CI. Types are checked by [tsrs](https://github.com/oxc-project/tsrs), which reports the same errors as TypeScript in less memory; `npm run typecheck:tsc` runs TypeScript itself to compare.

<details>
<summary>The rules</summary>

- No code comments, and no file over 800 lines of code.
- `src/renderer`, `src/preload`, `src/main/engine`, `src/bridge` and `extension` import only what `scripts/check-source.mjs` allows, so the engine never needs Electron and pages never reach Node.
- No unused code, import cycles or newly copied code.
- Tests are not switched off, and removing one needs a `Tests-removed: reason` line in the commit message.
- Database migrations that people already ran never change.
- New packages have one exact version, at least 7 days old, with a known licence and no install script.

</details>

<details>
<summary>Building for each system</summary>

`npm run linux` makes `dist/linux-unpacked` and a `.tar.gz` of it. `scripts/install-linux.sh` is the `install.sh` in that folder.

`npm run windows` builds the Windows installer, on Linux with Docker or Wine. `node e2e/windows.mjs` checks it on Windows.

`npm run mac` builds the Mac apps on Linux or macOS. Signing on Linux needs [rcodesign](https://github.com/indygreg/apple-platform-rs/releases).

</details>

<details>
<summary>The demo film and screenshots</summary>

`node design/demo/build.mjs` plays the real pages with the made-up library from `src/renderer/src/dev`, and writes `docs/demo.avif`, `docs/demo.mp4` and the screenshots. It needs ffmpeg, and Chromium from Playwright or the one named in `CHROMIUM`.

</details>

<details>
<summary>How sounds are tested</summary>

`scripts/eval-sounds.py` fetches the test sounds, `npm run eval:hear` reads them with the real models, `npm run eval:sounds` compares the search before and after, and `npm run eval:tune` sets the weights. `scripts/sound-words.py` fills in `src/main/local/page/sound-words.json`, the fixed list of words for sounds.

All test sounds are CC0. Their labels come from [FSD50K](https://zenodo.org/records/4060432) by Fonseca and others and from the [FMA dataset](https://github.com/mdeff/fma) by Defferrard and others, both CC BY 4.0. The spoken sentences come from [Common Voice](https://commonvoice.mozilla.org), CC0.

</details>

Sounds are heard with [CLAP](https://huggingface.co/laion/clap-htsat-unfused) (Apache 2.0) and [Moonshine](https://huggingface.co/UsefulSensors/moonshine) (MIT), which the app downloads.

Arc UI components in `src/renderer/src/components/arc` are MIT licensed copies, added with `node scripts/vendor-arc.mjs <name>`.

The extension contains [Mediabunny](https://github.com/Vanilagy/mediabunny), unchanged, under the [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/). It reads streams and joins them into one file.

## Licence

The code is public under the [Sustainable Use License](LICENSE.md). It is source available, not open source.

- **You may** use Crumbs for yourself or at work, change it, fork it, and share your version for free.
- **You may not** sell it, or charge for a product or hosted service built from it.
- **The name and logo** belong to Tzula AI. Give your fork its own.

Pull requests are welcome under the terms in [CONTRIBUTING.md](CONTRIBUTING.md). For a commercial licence, open an issue.

## Star history

<a href="https://www.star-history.com/#Tzula-AI/crumbs&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Tzula-AI/crumbs&type=Date&theme=dark">
    <img src="https://api.star-history.com/svg?repos=Tzula-AI/crumbs&type=Date" width="100%" alt="A chart of GitHub stars over time.">
  </picture>
</a>
