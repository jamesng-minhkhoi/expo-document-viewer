# expo-document-viewer

One native document viewer for Expo and React Native: PDFs, Word, spreadsheets, scans, photos and animated images, with the same features and behavior on iOS and Android.

> **Status: Phase 0 and 1 prototype, not published to npm.** The PDF viewer runs on both platforms (PDFKit on iOS, `androidx.pdf` on Android) in a simulator and an emulator. Verdicts come from recorded evidence, not from claims: `node scripts/verify.mjs` reads `evidence/` and prints the result. At commit `318acf0`, **21 gates PASS and 4 are NOT_RUN**. See [evidence/REPORT.md](evidence/REPORT.md).

| Proven (simulator and emulator, `interactive`) | Not proven |
|---|---|
| Open and first page, passwords, error codes, page navigation, outline, thumbnails, search, external and internal link taps, unmount and race safety, identical event behavior on both platforms | Anything on a physical device (`G-DEVICE-IOS`, `G-DEVICE-ANDROID`) |
| Android `androidx.pdf` control surface (spike S1a): 12 of 13 items pass; the library has no outline, so a small parser covers it | Screen readers (`G-A11Y-SCREENREADER`) and long-press text selection and copy (`G-SELECTION-COPY`) |
| Compressed outlines (object streams) parse on Android | Performance budgets: timings are emulated, so they are not compared with the budgets |
| | Encrypted-PDF outlines on Android, PDF JavaScript, rotation and background state, Android 16KB page size and API 28 to 34, native unit tests |

Details and every deviation from the spec: [docs/findings.md](docs/findings.md).

| Doc | What it holds |
|---|---|
| [docs/spec.md](docs/spec.md) | Requirements with acceptance criteria, formats, phases, edge-case walk, spikes, metrics |
| [docs/sdd.md](docs/sdd.md) | Solution design: API, iOS and Android design, cross-platform contract, performance design, testing, risks |
| [docs/architecture.md](docs/architecture.md) | Decisions: engine choice, the Rust question, who it is for |

## Who it is for

**Expo and React Native apps.** It is an Expo module with a typed JavaScript API, and it also works in bare React Native apps that install `expo-modules-core`.

It is **not** a drop-in library for apps written purely in Swift or Kotlin; those apps can already use PDFKit and `androidx.pdf` directly. The native engine code is kept free of Expo and React Native types, so a Swift package and an Android library can follow if there is demand.

## Why

Document viewing in React Native today means one of:

- a `WebView`, which is slow to start and has no built-in PDF renderer on Android;
- a community library with basic viewing but no search, text selection or annotations;
- a commercial SDK, which covers everything but adds cost and a large dependency;
- handing the file to another app, which leaves your UI and sends the file elsewhere.

## How it works

One small JS API over the platform's own PDF engine:

| Platform | Engine |
|---|---|
| iOS | PDFKit |
| Android | Jetpack `androidx.pdf` (Google's PDF viewer, currently beta) |

**Decision:** native engines. A Rust core was researched and deferred; it adds no rendering speed, and it returns only if a defined trigger fires. See [docs/architecture.md](docs/architecture.md).

## Principles

1. **Parity.** A feature ships only if it works on both iOS and Android. If a platform can't do it, it is left out of the API on both.
2. **On-device and private.** No file, text, path or password is sent to a third party.
3. **Your design.** You draw the page indicator, search bar, thumbnails and toolbar. The module gives you state, events, commands and insets, so it fits any design system.
4. **Performance is a feature.** Budgets for open time, scroll smoothness, memory and search are in the spec and checked by a benchmark harness on real devices; a regression fails the release.
5. **Small, stable API.** No engine types leak through it, so the engine can change underneath without breaking you.

## Planned API

```tsx
<DocumentView
  ref={viewRef}
  source={{ uri: "file:///.../report.pdf" }}
  contentInsets={{ top: 96, bottom: 80, left: 0, right: 0 }}
  onLoad={({ pageCount }) => {}}
  onFirstPageRendered={({ ms }) => {}}
  onPageChange={({ page, pageCount }) => {}}
  onPasswordRequired={() => viewRef.current?.unlock(askUser())}
  onSearchResult={({ count, index, done }) => {}}
  onError={({ code }) => {}}
/>

viewRef.current?.search("vaccination");
viewRef.current?.goToPage(12);
const thumb = await getThumbnail(uri, 0, 200);
```

The full API is in [docs/sdd.md](docs/sdd.md). It is a design, not shipped code.

## How formats are handled

PDF is the one format both platforms can render natively with rich features. Everything else has a native viewer of its own or is converted to PDF first, so one viewer and one feature set cover them.

| Format | Shown by | Notes |
|---|---|---|
| PDF | Native PDF viewer | All features below |
| DOC, DOCX, RTF, ODT, XLS, XLSX, ODS, CSV, PPT, PPTX, ODP, TIFF, TXT | Native PDF viewer, after conversion | Conversion runs on **your** backend through a converter function you provide; no file goes to a third party |
| JPG, PNG, HEIC, HEIF, WebP | Image viewer with zoom and pan | A PDF copy unlocks text and markup |
| GIF, animated images | Image viewer (animated) | Zoom and pan only; no markup or text |

The converter is a function `(file, format) => Promise<pdfUri>`. A reference converter may ship as a separate package; the viewer never depends on it.

## Roadmap

| Phase | Features |
|---|---|
| 0 | Benchmark harness, fixtures and device matrix; baselines; Android feasibility check |
| 1 | Open a local file, zoom, jump to page, thumbnails, outline, password-protected PDFs, search, select and copy text, links, vertical scroll |
| 2 | Converter and the multi-format matrix; photos and animated images |
| 3 | Photo and scan text layer, then highlights and notes saved to a new copy (the original is never altered) |
| 4 | Form filling and a drawn signature |

Phases 3 and 4 depend on an Android feasibility test. Anything that fails on either platform is dropped from both.

## Performance

Open time, scroll smoothness, memory and search latency have numeric budgets in the spec. They are measured on release builds on real devices by a harness that will live in this repo, so anyone can reproduce the results. A regression of more than 10% fails the release. The budgets are provisional until the first baseline is recorded; **nothing has been measured yet.**

## Out of scope

- Cryptographic or certified digital signatures.
- Editing a document's original text or pages, merging or splitting PDFs.
- Hosting a conversion service for you.
- Apps written purely in Swift or Kotlin (for now).

## FAQ

**Why not just use a WebView?** It is slow to start, and Android's WebView has no built-in PDF renderer.

**Why not `react-native-pdf`?** It covers basic viewing but has no search, text selection or annotations, which this module needs.

**Will it be written in Rust?** No, not for now. Rust does not make the renderer faster, since PDFKit and PDFium are already optimized native engines. It would be used only for shared code that must behave identically on both platforms, and only if a trigger in the architecture doc fires.

**Does it work in Expo Go?** No. It contains native code, so it needs a development build or an EAS build.

**Does my file leave the device?** Never to a third party. Conversion of non-PDF formats runs on a converter you provide.

## Contributing

The most useful things right now:

- Feedback on [docs/spec.md](docs/spec.md) and [docs/sdd.md](docs/sdd.md): missing edge cases, platform quirks you've hit, features you need.
- Real-world experience with PDFKit or `androidx.pdf` on mobile, especially what the Android library does and doesn't let a host control.
- Sample documents (with no private data) for the benchmark fixtures.

Open an issue to start a conversation.

## License

[MIT](LICENSE)
