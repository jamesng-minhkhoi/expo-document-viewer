# expo-document-viewer

One native document viewer for Expo and React Native: PDFs, Word, spreadsheets, scans, photos and animated images, with the same behavior on iOS and Android.

> **Status: pre-alpha. Nothing is published to npm and there is no working code yet.** This repo currently holds the spec and the plan. Watch or star it if you want to follow along, and open an issue if a requirement is missing.

## Why

Document viewing in React Native today means one of:

- a `WebView`, which is slow to start and has no built-in PDF renderer on Android;
- a community library with basic viewing but no search, text selection or annotations;
- a commercial SDK, which covers everything but adds cost and a large dependency;
- handing the file to another app, which leaves your UI and sends the file elsewhere.

This module aims to wrap the platform engines directly, behind one small JavaScript API:

| Platform | Engine |
|---|---|
| iOS | PDFKit |
| Android | Jetpack `androidx.pdf` (Google's PDF viewer, currently beta) |

## Principles

1. **Parity.** A feature ships only if it works on both iOS and Android. If a platform can't do it, it is left out of the API on both.
2. **On-device and private.** No file is sent to a third-party service.
3. **Your design.** The viewer exposes insets, page-indicator and toolbar slots, and events, so it fits your app instead of imposing a chrome.
4. **Performance is a feature.** Budgets for open time, scroll smoothness, memory and search are in the spec and checked by a public benchmark harness on real devices; a regression fails the release.
5. **Small API.** An Expo module with a typed JS API. The engine can change underneath without breaking you.

## How formats are handled

PDF is the one format both platforms can render natively with rich features. Everything else either has a native viewer of its own or is converted to PDF first, so one viewer and one feature set cover them all.

| Format | Shown by | Notes |
|---|---|---|
| PDF | Native PDF viewer (PDFKit / `androidx.pdf`) | All features below |
| DOC, DOCX, RTF, XLSX, CSV, TIFF, TXT | Native PDF viewer, after conversion | Conversion runs on **your** backend through a pluggable converter interface; no file goes to a third party |
| JPG, PNG, HEIC, HEIF, WebP | Image viewer with zoom and pan | A PDF copy unlocks text and markup |
| GIF, animated images | Image viewer (animated) | Zoom and pan only; no markup or text |

The converter is an interface you implement or plug in (for example a LibreOffice container you run). A reference converter may ship as a separate package; the viewer never depends on it.

## Planned features

| Phase | Features |
|---|---|
| 1 | Open a local file, zoom, jump to page, page indicator, thumbnails, outline, password-protected PDFs, search, select and copy text, links, vertical scroll |
| 2 | Pluggable converter and the multi-format matrix; animated images |
| 3 | Photo and scan text layer (on-device or your backend), then highlights and notes saved to a new copy (the original is never altered) |
| 4 | Form filling and a drawn signature |

Phases 3 and 4 depend on an Android feasibility test. Anything that fails on either platform is dropped from both. See [docs/spec.md](docs/spec.md) for requirements, edge cases and acceptance criteria.

## Out of scope

- Cryptographic or certified digital signatures.
- Editing a document's original text or pages, merging or splitting PDFs.
- Hosting a conversion service for you.

## Contributing

The most useful thing right now is feedback on [docs/spec.md](docs/spec.md): missing edge cases, platform quirks you've hit, features you need. Open an issue.

## License

[MIT](LICENSE)
