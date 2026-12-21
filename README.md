# expo-native-pdf

A native PDF viewer for Expo and React Native with the same behavior on iOS and Android.

> **Status: pre-alpha. Nothing is published to npm and there is no working code yet.** This repo currently holds the spec and the plan. Watch or star it if you want to follow along, and open an issue if a requirement is missing.

## Why

PDF viewing in React Native today means one of:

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
4. **Small API.** An Expo module with a typed JS API. The engine can change underneath without breaking you.

## Planned features

| Phase | Features |
|---|---|
| 1 | Open a local file, zoom, jump to page, page indicator, thumbnails, outline, password-protected PDFs, search, select and copy text, links, vertical scroll |
| 2 | Highlights and notes saved to a new copy (the original is never altered) |
| 3 | Form filling and a drawn signature |

Phase 2 and 3 depend on an Android feasibility test. Anything that fails on either platform is dropped from both. See [docs/spec.md](docs/spec.md) for requirements, edge cases and acceptance criteria.

## Out of scope

- Converting Word, spreadsheet or image files to PDF. Do that on your own backend, then open the PDF here.
- Cryptographic or certified digital signatures.
- Editing a PDF's original text or pages.

## Contributing

The most useful thing right now is feedback on [docs/spec.md](docs/spec.md): missing edge cases, platform quirks you've hit, features you need. Open an issue.

## License

[MIT](LICENSE)
