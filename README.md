<div align="center">

# expo-document-viewer

**Native PDF viewing for Expo and React Native. One API for iOS and Android.**

[![CI](https://github.com/jamesng-minhkhoi/expo-document-viewer/actions/workflows/ci.yml/badge.svg)](https://github.com/jamesng-minhkhoi/expo-document-viewer/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![pre-alpha](https://img.shields.io/badge/status-pre--alpha-orange)

<img src="docs/media/demo.gif" width="720" alt="The same reader app running on iOS and Android: scrolling a PDF, jumping to a chapter from the contents list, and searching for a word">

<sub>One React Native screen, two native engines. Recorded on a simulator and an emulator ([full-quality video](docs/media/demo.mp4), [source](demo/Reader.tsx)).</sub>

</div>

## Why

Showing a PDF in React Native usually means a slow `WebView` (which can't render PDFs on Android at all), a library without search or text selection, or a paid SDK with its own interface.

This module uses Apple's and Google's own engines, **PDFKit** and **androidx.pdf**, and lets you draw everything around the page. It has no networking code, so documents stay on the device.

<table>
<tr>
<td width="33%"><img src="docs/media/contents.png" alt="Contents list open over a PDF on iOS"></td>
<td width="33%"><img src="docs/media/search.png" alt="Search showing match 1 of 6 on iOS"></td>
<td width="33%"><img src="docs/media/password.png" alt="Password screen for a locked PDF on Android"></td>
</tr>
<tr>
<td align="center"><b>Contents and thumbnails</b></td>
<td align="center"><b>Search</b></td>
<td align="center"><b>Password-protected files</b></td>
</tr>
</table>

Also: link taps as events, text selection, page and zoom events, and typed errors for corrupt or missing files.

## Use it

```tsx
const viewer = useRef<DocumentViewHandle>(null);

<DocumentView
  ref={viewer}
  style={{ flex: 1 }}
  source={{ uri }} // a local file:// URI
  onPageChange={({ page, pageCount }) => setLabel(`${page + 1} / ${pageCount}`)}
  onPasswordRequired={() => setAskPassword(true)}
  onSearchResult={({ count, index }) => setMatch({ count, index })}
/>;

viewer.current?.search("meteor");
viewer.current?.goToPage(4);
const chapters = await viewer.current?.getOutline();
```

[Full API](docs/api.md) · [The reader in the video, about 200 lines](demo/Reader.tsx)

## Try it

Not on npm yet. Run the example from source:

```bash
git clone https://github.com/jamesng-minhkhoi/expo-document-viewer && cd expo-document-viewer
npm ci --legacy-peer-deps && npm run build
cd example && npm install --legacy-peer-deps
npx expo run:ios   # or run:android
```

Needs Expo SDK 58, iOS 16.4+, Android 9+ (API 28), and a development build (not Expo Go). In your own app, add the config plugin: `"plugins": ["expo-document-viewer"]`.

## Status

Pre-alpha. It runs on an iOS simulator and an Android emulator, and has **not been tested on a physical device**.

| | |
|---|---|
| **Now** | PDF: open, scroll, zoom, contents, thumbnails, search, links, passwords |
| **Next** | Word, spreadsheets, slides and images, through a converter you host |
| **Later** | Highlights and notes, form filling, signatures |

### Known issues

- **iOS:** "next match" can scroll past the match, so it ends up off screen.
- **iOS:** `contentInsets.top` is not applied when a document opens, and `goToPage` doesn't animate.
- **Android:** search highlights are too dark, and the engine briefly shows its own page label while scrolling.

## Contribute

Fixing a known issue or trying it on a real phone helps most. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

Design docs: [spec](docs/spec.md) · [solution design](docs/sdd.md) · [decisions](docs/architecture.md) · [findings](docs/findings.md) · [test evidence](evidence/REPORT.md)

[MIT](LICENSE)
