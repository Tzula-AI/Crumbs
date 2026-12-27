# Magpie

Save what you see on your Mac and find it again.

- Click the floating button, or press ⌥⇧S, to save the screen with a note. ⌥⇧A saves an area. ⌥⇧F searches.
- Drop pictures and links on the button, or drop or paste them into the window.
- If Spotify or Music is playing, the song appears next to the area button.
- Search by words, meaning, type or colour. Press Return to ask a question.
- Arrange anything on a board and export it as a picture.

Everything is stored in `~/Library/Application Support/Magpie/library`. When AI is on, saved pictures and text are sent to the server in Settings to write titles, tags and summaries.

## Develop

```
npm ci
npm rebuild electron --ignore-scripts=false
npm run dev
npm test
npm run test:app
npm run mac
```

`npm run mac` builds the Mac apps on Linux or macOS. Signing on Linux needs [rcodesign](https://github.com/indygreg/apple-platform-rs/releases).

Arc UI components in `src/renderer/src/components/arc` are MIT licensed copies, added with `node scripts/vendor-arc.mjs <name>`.
