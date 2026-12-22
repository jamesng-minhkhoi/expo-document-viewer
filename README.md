<div align="center">

# expo-document-viewer

**PDF, Word, Excel, photos and text files in one native viewer for Expo and React Native. One API for iOS and Android.**

[![CI](https://github.com/jamesng-minhkhoi/expo-document-viewer/actions/workflows/ci.yml/badge.svg)](https://github.com/jamesng-minhkhoi/expo-document-viewer/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![pre-alpha](https://img.shields.io/badge/status-pre--alpha-orange)

<img src="docs/media/demo.gif" width="720" alt="The same reader app running on iOS and Android: scrolling a PDF, jumping to a chapter from the contents list, and searching for a word">

<sub>One React Native screen, two native engines. Recorded on a simulator and an emulator ([full-quality video](docs/media/demo.mp4), [source](demo/Reader.tsx)).</sub>

</div>

## Why

Showing a document in React Native usually means a slow `WebView` (which can't render PDFs on Android at all), a library without search or text selection, or a paid SDK with its own interface.

This module uses Apple's and Google's own engines, **PDFKit** and **androidx.pdf**, and lets you draw everything around the page. It has no networking code, so documents stay on the device.

### More than PDF

Give it any of these files. There is nothing to configure and no server.

| File | How it opens |
|---|---|
| **PDF** | Straight in the native engine |
| **Photos**: JPEG, PNG, HEIC, WebP | As a page, turned the right way up |
| **GIF** | Plays, with zoom |
| **Word** `.docx` · **Excel** `.xlsx` · **RTF** · **CSV** · **plain text** | Laid out as pages on the phone, so search, text selection and thumbnails work as in a PDF |

The phone writes the pages to a separate PDF copy in the app's cache; your file is never changed. Word and Excel files show their content faithfully, but not pixel for pixel: [what is kept and what is not](docs/api.md#file-formats). Everything except PDF needs version 0.3.0 or later.

<table>
<tr>
<td width="33%"><img src="docs/media/contents.png" alt="Contents list open over a PDF on iOS"></td>
<td width="33%"><img src="docs/media/search.png" alt="Search showing match 2 of 6 on iOS"></td>
<td width="33%"><img src="docs/media/password.png" alt="Password screen for a locked PDF on Android"></td>
</tr>
<tr>
<td align="center"><b>Contents and thumbnails</b></td>
<td align="center"><b>Search</b></td>
<td align="center"><b>Password-protected files</b></td>
</tr>
</table>

### Your bars follow the reader

<div align="center">
<img src="docs/media/gestures.gif" width="560" alt="On iOS and Android: scrolling down hides the header and page strip, scrolling up brings them back, one tap on the page hides or shows them, and a double tap zooms without moving them">

<sub>Dots show the fingers. <a href="docs/media/gestures.mp4">Full-quality video</a></sub>
</div>

| Gesture | What you get |
|---|---|
| Scroll down | `onScrollIntent` with `direction: "down"`: hide your bars |
| Scroll up, or reach the end | `onScrollIntent` with `direction: "up"` or `atEnd: true`: show them |
| Tap the page | `onTap`: toggle them |
| Double tap or pinch | Zooms; reported by `onScaleChange` |
| Tap a link | `onLinkPress` only |

```tsx
<DocumentView
  source={{ uri }}
  onScrollIntent={({ direction, atEnd }) => setBarsShown(direction === "up" || atEnd)}
  onTap={() => setBarsShown((shown) => !shown)}
/>
```

One event per change of direction, not one per frame. `onScrollIntent` and `onTap` need version 0.2.0 or later. [Full example](docs/api.md#hide-your-bars-on-scroll)

Also: link taps as events, text selection, page events, and typed errors for corrupt or missing files.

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

## Install

```bash
npx expo install expo-document-viewer
```

Add the config plugin to `app.json`, then rebuild the native app:

```json
{ "expo": { "plugins": ["expo-document-viewer"] } }
```

```bash
npx expo prebuild
npx expo run:ios   # or run:android
```

Needs Expo SDK 58, iOS 16.4+, Android 9+ (API 28), and a development build (not Expo Go).

To run the example app from source, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Status

Pre-alpha. It runs on an iOS simulator and an Android emulator, and has **not been tested on a physical device**.

| | |
|---|---|
| **Now** | PDF, Word, Excel, RTF, CSV, text, photos and GIF: open, scroll, zoom, thumbnails, search. PDF also: contents, links, passwords |
| **Not planned** | PowerPoint, TIFF, old `.doc` and `.xls`, password-protected Office files: you get `UNSUPPORTED_FORMAT` |
| **Later** | Highlights and notes, form filling, signatures |

## Contribute

Trying it on a real phone helps most. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

Design docs: [spec](docs/spec.md) · [solution design](docs/sdd.md) · [decisions](docs/architecture.md) · [findings](docs/findings.md) · [test evidence](evidence/REPORT.md)

[MIT](LICENSE)
