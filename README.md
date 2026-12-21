# expo-document-viewer

**A native document viewer for Expo and React Native, with the same features and behavior on iOS and Android.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Status: pre-alpha](https://img.shields.io/badge/status-pre--alpha-orange)
![Platforms: iOS and Android](https://img.shields.io/badge/platforms-iOS%20%7C%20Android-lightgrey)
![Expo SDK 58](https://img.shields.io/badge/Expo-SDK%2058-000020)

PDFKit on iOS. Jetpack `androidx.pdf` on Android. One small JavaScript API on top. You draw the interface; the module gives you fast native rendering, search, selection, passwords, thumbnails and an outline.

> **Status: pre-alpha.** It works end to end on an iOS simulator and an Android emulator, but it is **not published to npm** and has **not been tested on a physical device**. [What is and isn't proven](#what-works-today) is spelled out below, and every claim is backed by recorded evidence you can re-run.

---

## Contents

- [The problem](#the-problem)
- [Why this exists](#why-this-exists)
- [What works today](#what-works-today)
- [A quick look](#a-quick-look)
- [Requirements](#requirements)
- [Try it](#try-it)
- [API](#api)
- [How it works](#how-it-works)
- [How claims are proven](#how-claims-are-proven)
- [Roadmap](#roadmap)
- [Project layout](#project-layout)
- [Contributing](#contributing)
- [FAQ](#faq)
- [License](#license)

---

## The problem

Showing a user's document inside a React Native app sounds like one line of code. In practice every option has a catch:

| Approach | What goes wrong |
|---|---|
| **A `WebView`** | Slow to start. Android's WebView cannot display PDFs natively, so you end up with two different code paths, or a blank screen on Android. No search, no selection hooks, no control over insets. |
| **A community PDF library** | Fine for "show page 1", but typically no text search, no text selection, no annotations, and a thin native layer you cannot extend. Maintenance and new-architecture support vary. |
| **A commercial SDK** | Covers everything, but adds licence cost and a large dependency, and often a heavy, opinionated interface that fights your design system. |
| **Opening the file in another app** | The document leaves your app and your design, and may leave the device. |
| **Doing it yourself** | You rebuild the same hard parts in Swift and Kotlin: password prompts, corrupt-file handling, cancelling a load when the user navigates away, memory, accessibility. Then you keep the two platforms in sync. |

The result is that most apps ship a PDF screen that is slow, behaves differently on each platform, or sends the document somewhere it shouldn't go.

## Why this exists

This project grew out of a production need: showing **private user documents** (medical records, contracts, receipts) quickly, with the same behavior on both platforms, and without sending them to a third party.

It rests on a few convictions:

1. **Use the platform's own engine.** PDFKit and `androidx.pdf` are already fast, accessible and maintained by Apple and Google. A wrapper that adds no rendering of its own cannot be slower than the platform, and it gets text selection and screen-reader support for free. (A Rust renderer was researched and set aside for this reason; see [the decision record](docs/architecture.md).)
2. **Parity or nothing.** If a feature cannot work on both iOS and Android, it is left out of the API on both. You never write `if (Platform.OS === ...)` around the viewer.
3. **You own the interface.** The module draws the page; you draw the page indicator, search bar, thumbnails and toolbar. It reports state through events and accepts commands, so it fits any design.
4. **Privacy by design.** The module opens a local file and contains no networking code, so nothing is sent anywhere. You decide how a document gets onto the device.
5. **Performance is a requirement.** The spec sets numeric budgets for open time, scroll smoothness, memory and search latency, and a benchmark harness is part of the repo. (Budgets are not yet verified on real devices; see below.)
6. **Evidence over claims.** Nothing in this repo is "done" because someone said so. See [How claims are proven](#how-claims-are-proven).

## What works today

Phase 0 and 1 of the [roadmap](#roadmap) run on an **iOS 26 simulator** and an **Android 16 emulator**. The verifier currently reports **21 gates PASS and 4 NOT_RUN** (see [`evidence/REPORT.md`](evidence/REPORT.md)).

| Works (proven on simulator and emulator) | Not proven yet |
|---|---|
| Open a local PDF and show the first page, with a timing event | Any behavior on a **physical device** |
| Password-protected PDFs: prompt, wrong password, retry | **Screen readers** (VoiceOver and TalkBack) |
| Typed error codes for corrupt, empty, non-PDF and missing files, with no crash | **Long-press text selection and copy** (wired, not automated) |
| Go to page, page and zoom events, vertical scroll, content insets | **Performance budgets**: timings so far are emulated, so they are not compared with the budgets |
| Outline (table of contents), including PDFs that compress it, and thumbnails | Rotation and backgrounding, PDF JavaScript, Android 16KB pages, Android 9 to 14, native unit tests |
| Search with streaming results, next and previous, clear | Outlines in **encrypted** PDFs on Android |
| Link taps (external URL and internal page) delivered as events | |
| Safe unmounting while loading or searching; stale results never reach a newer document | |
| Identical event behavior on both platforms | |

Android note: `androidx.pdf` (beta) has no outline API, so the module reads the outline itself with a small parser (plain and compressed PDFs). Details and every deviation from the spec are in [`docs/findings.md`](docs/findings.md).

## A quick look

> This is the real API, but the package is not on npm yet. See [Try it](#try-it) to run it today.

```tsx
import { useRef } from "react";
import { DocumentView, getThumbnail, type DocumentViewHandle } from "expo-document-viewer";

export function Reader({ uri }: { uri: string }) {
  const viewer = useRef<DocumentViewHandle>(null);

  return (
    <DocumentView
      ref={viewer}
      style={{ flex: 1 }}
      source={{ uri }}                       // a local file:// URI
      contentInsets={{ top: 96, bottom: 80, left: 0, right: 0 }}
      onLoad={({ pageCount, hasTextLayer }) => { /* show your page indicator */ }}
      onFirstPageRendered={({ ms }) => { /* log time to first page */ }}
      onPageChange={({ page, pageCount }) => { /* update "3 / 12" */ }}
      onPasswordRequired={() => viewer.current?.unlock(askUserForPassword())}
      onSearchResult={({ count, index, done }) => { /* update your search bar */ }}
      onLinkPress={({ url, page }) => { /* you decide what a link does */ }}
      onError={({ code, message }) => { /* code is a closed set, see below */ }}
    />
  );
}

// Elsewhere: search, jump, thumbnails, outline
viewer.current?.search("vaccination");
viewer.current?.nextMatch();
viewer.current?.goToPage(12);
const outline = await viewer.current?.getOutline();
const thumb = await getThumbnail(uri, 0, 200);   // { uri, width, height }
```

## Requirements

| | Minimum |
|---|---|
| Expo SDK | 58 (React Native 0.88, New Architecture) |
| iOS | 16.4 |
| Android | `minSdkVersion` 28, `compileSdkVersion` 36, `compileSdkExtension` 19 |
| Build | Development build or EAS build. **Not Expo Go**: the module contains native code. |

The config plugin raises the Android SDK settings for you (`compileSdkVersion`, `minSdkVersion`, and the `compileSdkExtension` that `androidx.pdf` needs) and fails the build with a clear message if your `minSdkVersion` is below 28. Add it in `app.json`:

```json
{ "expo": { "plugins": [["expo-document-viewer", { "minSdkVersion": 28 }]] } }
```

Set `compileSdkVersion` in the same options if another dependency in your app needs a newer one; the plugin never lowers it. `ENGINE_UNAVAILABLE` is the error code for the viewer engine not being usable at runtime.

## Try it

The package is not on npm yet, so run it from source. These steps mirror [the CI workflow](.github/workflows/ci.yml).

```bash
git clone https://github.com/jamesng-minhkhoi/expo-document-viewer
cd expo-document-viewer
npm ci --legacy-peer-deps
npm run build                 # compiles src/ to build/

cd example
npm install --legacy-peer-deps
npx expo run:ios              # or: npx expo run:android
```

You need Xcode for iOS and the Android SDK for Android. The example app has a screen for each scenario (open, password, errors, navigation, search, links, lifecycle), using the fixture PDFs in [`conformance/fixtures/`](conformance/fixtures).

Run the checks:

```bash
npm run typecheck && npm run lint && npm test   # TypeScript
npm run verify                                  # read the recorded evidence and print every gate
npm run verify:selftest                         # prove the verifier rejects tampered evidence
```

## API

### `<DocumentView />` props

| Prop | Type | Notes |
|---|---|---|
| `source` | `{ uri: string }` | A local `file://` URI. Downloading is your job. |
| `initialPage` | `number` | Zero-based. |
| `contentInsets` | `{ top, bottom, left, right }` | Let pages scroll under or clear of your own header and bar. |
| `minScale`, `maxScale` | `number` | Zoom limits. |
| `accessibilityLabel`, `accessibilityHint` | `string` | Forwarded to the native view. |
| `style` | `StyleProp<ViewStyle>` | |

### Events

| Event | Payload | When |
|---|---|---|
| `onLoad` | `{ pageCount, hasTextLayer, hasOutline, isForm }` | The document opened. `hasTextLayer: false` means a scan: show "no searchable text". |
| `onFirstPageRendered` | `{ ms }` | Milliseconds from open to first painted page. |
| `onPageChange` | `{ page, pageCount }` | Zero-based page. |
| `onScaleChange` | `{ scale }` | Zoom changed. |
| `onPasswordRequired` | none | Fires before any page is shown. Call `unlock(password)`. |
| `onSearchResult` | `{ count, index, done }` | Streams as matches are found; `done` is `true` exactly once. |
| `onSelectionChange` | `{ hasSelection }` | Text selection started or cleared. |
| `onLinkPress` | `{ url?, page? }` | A link was tapped. The module never opens a URL itself. |
| `onError` | `{ code, message }` | `code` is one of the values below. |

### Methods (on the ref)

| Method | Purpose |
|---|---|
| `goToPage(page, animated?)` | Scroll to a page. |
| `unlock(password)` | Answer `onPasswordRequired`. A wrong password raises `WRONG_PASSWORD` and you can try again. |
| `search(query, { caseSensitive? })` | Start a search. Results arrive through `onSearchResult`. |
| `nextMatch()`, `previousMatch()`, `clearSearch()` | Move between matches or clear them. |
| `getSelectedText()` | `Promise<string \| null>` |
| `getOutline()` | `Promise<OutlineItem[]>`: nested `{ title, page, children }`. Empty when the PDF has none. |

### Functions (no mounted view needed)

| Function | Returns |
|---|---|
| `getDocumentInfo(uri, password?)` | `{ pageCount, pageSizes, hasTextLayer }` |
| `getThumbnail(uri, page, width, password?)` | `{ uri, width, height }`: a JPEG in the module's cache folder. |

### Error codes

`FILE_NOT_FOUND`, `NOT_A_PDF`, `CORRUPT`, `PASSWORD_REQUIRED`, `WRONG_PASSWORD`, `UNSUPPORTED_FORMAT`, `UNSUPPORTED_FEATURE`, `OUT_OF_MEMORY`, `ENGINE_UNAVAILABLE`, `CANCELLED`, `INTERNAL`. They are a closed set: map them to your own messages.

The full design of this API, including event ordering rules, is in [`docs/sdd.md`](docs/sdd.md).

## How it works

```
Your app (React Native)
   │   <DocumentView>, getThumbnail, getDocumentInfo          src/ (TypeScript)
   ▼
Expo native module
   ├─ iOS (Swift)                      └─ Android (Kotlin)
   │    PDFKit                              androidx.pdf  +  PdfRenderer (thumbnails)
   ▼                                        ▼
 Apple's engine                          Google's engine
```

- The JavaScript layer is thin and typed. Importing the package does no native work until you use it.
- Each platform has one **engine adapter** (the only code that touches PDFKit or `androidx.pdf`). It uses plain Swift and Kotlin types, so a future native-only package is possible without a rewrite.
- Every open gets an internal token. If you open another document while one is loading, results from the first are dropped before they reach JavaScript.
- Opening, unlocking and thumbnails run off the main thread (iOS dispatch queues, Android coroutines on `Dispatchers.IO`).

Read more: [spec](docs/spec.md) (what it must do), [SDD](docs/sdd.md) (how), [architecture decisions](docs/architecture.md) (why).

## How claims are proven

Most repos say "it works". This one proves it, and you can check.

- Every requirement maps to a **gate** (for example `G-IOS-SEARCH`, `G-ANDROID-LINKS`, `G-PARITY-TRACE`).
- Running a gate records **evidence**: command, exit code, logs, screenshots from the simulator or emulator, and an event trace from the example app, all under [`evidence/`](evidence).
- A single script, [`scripts/verify.mjs`](scripts/verify.mjs), decides each verdict from those files only: `PASS`, `FAIL`, `BLOCKED` or `NOT_RUN`. Nothing is typed by hand. Unobserved means `NOT_RUN`, never `PASS`.
- Evidence must be **fresh**: it records the source tree it ran against, and the verifier rejects it if the code changed or the tree was dirty.
- Checks are real: a screenshot must not be blank and must differ from the loading screen; "no crash" means the process is alive and no crash report appeared; error gates assert the exact code.
- Every assertion has a **negative control**, and `npm run verify:selftest` feeds tampered evidence to the verifier and expects rejection.
- Parity is checked by comparing the iOS and Android traces, error codes, search results and outlines from the same scenario.

Simulators and emulators reach the `interactive` proof level at most. Anything needing a physical device stays `NOT_RUN` until someone runs it on one.

## Roadmap

| Phase | What | State |
|---|---|---|
| 0 | Benchmark harness, fixtures, device matrix, Android feasibility check (S1a) | Done on simulator and emulator |
| 1 | PDF viewer: open, navigate, passwords, search, selection, links, thumbnails, outline | Done on simulator and emulator; device walk pending |
| 2 | Pluggable converter so Word, spreadsheets, presentations, RTF, TIFF and text open as PDF; photos and animated images | Designed |
| 3 | Text layer for photos and scans, then highlights and notes saved to a new copy (the original is never altered) | Designed; needs an Android markup spike |
| 4 | Form filling and a drawn signature | Designed |

In phase 2, conversion runs on **your** backend through a function you provide (`(file, format) => Promise<pdfUri>`); the viewer never uploads a file. Anything that cannot work on both platforms is dropped from both.

## Project layout

```
src/               TypeScript API and component
ios/               Swift: module, view, PDFKit engine adapter
android/           Kotlin: module, view, androidx.pdf engine adapter
plugin/            Expo config plugin (Android SDK requirements)
example/           Example app with one screen per scenario
conformance/       Fixture PDFs and golden event traces
bench/             Benchmark schema and baselines
scripts/           Gate runners, verifier, self-test
evidence/          Recorded proof and the generated report
docs/              spec.md, sdd.md, architecture.md, findings.md
```

## Contributing

Contributions are very welcome, especially while the design is still easy to shape. Start with **[CONTRIBUTING.md](CONTRIBUTING.md)**.

The most useful things right now:

- **Run it on a real device** and report what you see (iPhone or Android, model and OS version).
- **Review the [spec](docs/spec.md) and [SDD](docs/sdd.md)**: missing edge cases, platform quirks you've hit, features you need.
- **Pick up an open item** from the "Not proven yet" column: a rotation and backgrounding scenario, an Android 16KB-page check, an API 28 to 34 matrix, native XCTest or JUnit tests, a screen-reader walk.
- **Share what `androidx.pdf` does and doesn't let a host control.** It is beta, and field reports help.
- **Contribute fixture documents** with no private data.

## FAQ

**Why not just use a WebView?** It is slow to start, and Android's WebView has no built-in PDF renderer.

**Why not an existing PDF library?** The common ones cover basic viewing but not search, text selection or annotations, which this module needs. Commercial SDKs cover them but add cost and a heavy dependency.

**Will it be written in Rust?** Not for now. Rust would not make rendering faster, since PDFKit and PDFium are already optimized native engines. It would be used only for shared code that must behave identically on both platforms, and only if a trigger in [the decision record](docs/architecture.md) fires.

**Does it work in Expo Go?** No. It contains native code, so it needs a development build or an EAS build.

**Does it work in a bare React Native app?** It is an Expo module, so it works in bare apps that have installed `expo-modules-core`. It has only been exercised in the Expo example app.

**What about apps written purely in Swift or Kotlin?** Not supported today: those apps can use PDFKit and `androidx.pdf` directly. The native code is kept free of Expo types so native packages could follow if there is demand.

**Does my file leave the device?** Not through this module: it opens a local file and contains no networking code.

**Is it production ready?** No. It is pre-alpha and unproven on physical devices. Use it to evaluate, or to help build it.

## License

[MIT](LICENSE)
