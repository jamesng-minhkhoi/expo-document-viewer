# Solution design document (SDD)

Status: **DRAFT for review.** Implements [spec.md](spec.md) with option A (native engines). Requirement IDs (R1, A1.1, ...) refer to the spec.

Claim status: `verified` (inspected), `attributed` (source named), `inferred` (reasoned, not tested), `unverified`. Native API names below come from the platform documentation as I know it; every item marked `unverified` is checked by spike S1a, S1b or in Phase 1 before it is relied on.

## 1. Scope

In scope: a typed JS API, an Expo native module for iOS and Android, the example app, the benchmark harness and the conformance suite. Out of scope: the conversion service (the module defines the converter interface only), a custom rendering engine, and Rust (deferred, see [architecture.md](architecture.md)).

## 2. Constraints

| Constraint | Source |
|---|---|
| Expo module (Swift and Kotlin), development builds only | spec R12 |
| New Architecture (Fabric) support | spec A12.2 |
| iOS PDFKit; Android `androidx.pdf` 1.0.0-beta01, read and render backported to minSdk 28 | spec section 5 |
| Both platforms must pass every requirement | spec principle 1 |
| No third-party network use | spec principle 2 |
| Host draws its own chrome | spec principle 3 |
| Performance budgets met on release builds on real devices | spec R11 |

## 3. Architecture

```
Host app (React Native)
  |  <DocumentView>, src/convert, getThumbnail, getDocumentInfo     (src/, TypeScript)
  v
Expo module "ExpoDocumentViewer"                                      (JS <-> native bridge)
  |-- iOS (Swift)                      |-- Android (Kotlin)
  |   DocumentView : ExpoView          |   DocumentView : ExpoView
  |   PDFView (PDFKit)                 |   PdfViewerFragment (androidx.pdf)
  |   SearchController                 |   SearchController
  |   ThumbnailService (PDFPage)       |   ThumbnailService (PdfRenderer)
  |   AnnotationWriter (phase 3, 4)    |   AnnotationWriter (phase 3, 4)
  v                                    v
PDFKit                                androidx.pdf, android.graphics.pdf.PdfRenderer
```

Layers:

1. **JS API (`src/`).** Typed props, events and an imperative handle. No engine types leak through it.
2. **Module core (per platform).** Owns the view, document session, threading, event emission and the error model. The two cores implement the same state machine (section 8).
3. **Engine adapter (per platform).** The only code that touches PDFKit or `androidx.pdf`. If an engine changes or is replaced, only the adapter changes (section 12). Adapters and services use plain Swift and Kotlin types and import nothing from Expo or React Native; the Expo view and event code sits above them. This keeps a future Swift package and Android library possible without a rewrite (architecture.md, decision 2).
4. **Services.** Thumbnails, outline, search, annotation writing. Each is behind a small interface with one implementation per platform.

## 4. Public API (TypeScript)

```ts
export type Insets = { top: number; bottom: number; left: number; right: number };

export type ViewerErrorCode =
  | "FILE_NOT_FOUND" | "NOT_A_PDF" | "CORRUPT" | "PASSWORD_REQUIRED"
  | "WRONG_PASSWORD" | "UNSUPPORTED_FORMAT" | "UNSUPPORTED_FEATURE"
  | "OUT_OF_MEMORY" | "ENGINE_UNAVAILABLE" | "CANCELLED" | "INTERNAL";

export type DocumentViewProps = {
  source: { uri: string };            // file:// only in v1
  initialPage?: number;               // zero-based
  contentInsets?: Insets;
  minScale?: number;
  maxScale?: number;
  scrollIntentThresholds?: { down?: number; up?: number };  // points, default 24 and 12
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;

  onLoad?: (e: { pageCount: number; hasTextLayer: boolean; hasOutline: boolean; isForm: boolean }) => void;
  onFirstPageRendered?: (e: { ms: number }) => void;
  onPageChange?: (e: { page: number; pageCount: number }) => void;
  onScaleChange?: (e: { scale: number }) => void;
  onPasswordRequired?: () => void;
  onSearchResult?: (e: { count: number; index: number; done: boolean }) => void;
  onSelectionChange?: (e: { hasSelection: boolean }) => void;
  onLinkPress?: (e: { url?: string; page?: number }) => void;
  onScrollIntent?: (e: { direction: "up" | "down"; atTop: boolean; atEnd: boolean }) => void;
  onTap?: (e: { x: number; y: number }) => void;
  onError?: (e: { code: ViewerErrorCode; message: string }) => void;
};

export type OutlineItem = { title: string; page: number; children: OutlineItem[] };

export interface DocumentViewHandle {
  goToPage(page: number, animated?: boolean): void;
  unlock(password: string): void;
  search(query: string, options?: { caseSensitive?: boolean }): void;
  nextMatch(): void;
  previousMatch(): void;
  clearSearch(): void;
  getSelectedText(): Promise<string | null>;
  getOutline(): Promise<OutlineItem[]>;
  // Phase 3 and 4
  setTool(tool: Tool | null): void;
  undo(): void;
  redo(): void;
  saveAnnotated(destinationUri: string): Promise<void>;
}

// Module-level, no mounted view needed
export function getDocumentInfo(uri: string, password?: string): Promise<{ pageCount: number; pageSizes: { w: number; h: number }[]; hasTextLayer: boolean }>;
export function getThumbnail(uri: string, page: number, width: number, password?: string): Promise<{ uri: string; width: number; height: number }>;
export function clearConvertedFiles(): Promise<void>;
```

API rules:

- Events are the only way state leaves the module. There is no polling API.
- Every call that can fail either raises `onError` (view calls) or rejects with a `ViewerErrorCode` (promise calls).
- `getThumbnail` and `getDocumentInfo` open the file themselves, so a document list can show thumbnails without mounting a viewer. The returned thumbnail file lives in the module's cache folder and the host may move or delete it.
- `password` as a module-level argument is used for that one call and not retained (A3.3).
- The API never exposes engine objects, annotation classes or platform view ids.

## 5. Repository layout

```
expo-document-viewer/
  src/                  TypeScript API, component, converters (src/convert)
  ios/                  Swift: ExpoDocumentViewerModule, DocumentView, services
  android/              Kotlin: ExpoDocumentViewerModule, DocumentView, services
  plugin/               Expo config plugin (Android dependency and SDK settings)
  example/              Expo example app: host chrome pattern, every feature, conformance screens
  bench/                Benchmark app scenarios, device scripts, baselines, result schema
  conformance/          Cross-platform conformance suite and golden event traces
  docs/                 spec.md, sdd.md, architecture.md
```

Created with `create-expo-module`; platforms `apple` and `android` in `expo-module.config.json`. `core/` (Rust) does not exist unless the trigger in architecture.md fires.

## 6. iOS design (PDFKit)

### 6.1 View

`DocumentView : ExpoView` hosts one `PDFView`. Configuration (all `attributed`, PDFKit API):

- `displayMode = .singlePageContinuous`, `displayDirection = .vertical`, `autoScales = true`.
- `pdfView.usePageViewController(false)`; horizontal paging is never enabled (A2.6).
- PDFKit's own thumbnails view is not used; the host draws its strip from `getThumbnail`.
- `minScaleFactor` and `maxScaleFactor` from `minScale` and `maxScale`.

### 6.2 Loading (R1, R3, R9)

1. `source` change creates an `openId`, cancels the previous load.
2. On a utility queue: validate the file exists and is non-empty (`FILE_NOT_FOUND`, `CORRUPT`); read the first 1024 bytes and check the `%PDF-` signature (`NOT_A_PDF`); create `PDFDocument(url:)` (`CORRUPT` if nil).
3. If `document.isLocked`: emit `onPasswordRequired` and wait. `unlock(password)` calls `document.unlock(withPassword:)` on the same queue; failure emits `WRONG_PASSWORD`; the document is not assigned to the view while locked.
4. Assign `pdfView.document` on the main queue only if `openId` still matches, then emit `onLoad`.
5. `onFirstPageRendered`: PDFKit has no first-paint callback. Measure from the open call to the first display-link tick after `PDFViewVisiblePagesChanged` reports page 0 visible. This is an approximation of a paint, `unverified` precision; Phase 0 validates it against Instruments signposts and records the offset.

### 6.3 Navigation and state (R2)

- Page: `Notification.Name.PDFViewPageChanged` to `onPageChange`; `goToPage` uses `pdfView.go(to: PDFPage)`.
- Scale: `.PDFViewScaleChanged` to `onScaleChange`.
- Insets: apply to the `UIScrollView` that PDFKit places inside `PDFView` (`contentInset`, `scrollIndicatorInsets`). That scroll view is an implementation detail of PDFKit, so this is `unverified` across iOS versions; Phase 1 tests it on the minimum and the current iOS, and the fallback is to size the view's frame with the inset (documented in the example app).
- Rotation and background: PDFKit preserves page; store `currentPage` and `scale` and restore on `layoutSubviews` after a bounds change.
- Mixed and rotated pages: handled by PDFKit; covered by fixtures.
- Scroll intent (A2.9): the scroll view's `contentOffset` is observed with KVO, because PDFKit owns its delegate. `ScrollIntentTracker` holds the rules; the Kotlin file of the same name mirrors it. Android uses `setOnScrollChangeListener`, and counts movement as the reader's from the touch slop until the next touch, which covers a fling.
- Page tap (A2.10): a separate single-tap recognizer that waits for a double tap and a long press to fail. Android uses `onSingleTapConfirmed`, after the link lookup finds nothing.

### 6.4 Text (R4)

- Search: `document.beginFindString(_:withOptions:)` with a `PDFDocumentDelegate` receiving `didMatchString`; matches accumulate into an array, `onSearchResult` is emitted in batches (at most every 100 ms), `done` set from `documentDidEndDocumentFind`. Highlights go to `pdfView.highlightedSelections`; the current match uses `setCurrentSelection(_:animate:)` and `go(to:)`. A new query or `clearSearch` calls `cancelFindString`.
- Selection: PDFKit's built-in selection handles and copy menu; `getSelectedText` returns `pdfView.currentSelection?.string`; `PDFViewSelectionChanged` to `onSelectionChange`.
- Links: `PDFViewDelegate.pdfViewWillClick(onLink:with:)` returns control to JS as `onLinkPress {url}`; internal destinations resolve to `{page}` and scroll. External URLs are never opened by the module.
- `hasTextLayer`: true if any of the first N pages (N = 5) has non-empty `page.string`; reported in `onLoad`. Scans are image-only, so this is a heuristic and is documented as such.

### 6.5 Thumbnails and outline (A2.4, A2.5)

- Thumbnails: `PDFPage.thumbnail(of:for:)` on a background queue, written as JPEG into the module cache folder, with an in-memory `NSCache` that is cleared on a memory warning.
- Outline: walk `document.outlineRoot`; the page index comes from `outline.destination?.page` and `document.index(for:)`. `hasOutline` is false when `outlineRoot` is nil.

### 6.6 Markup, forms, signature (R7, R8; phases 3 and 4)

- Highlight: from `currentSelection`, build a `PDFAnnotation(bounds:forType:.highlight)` per line with `quadrilateralPoints`, add to the page.
- Note: `.text` annotation with `contents`.
- Signature: a drawn path becomes a `.ink` annotation, placed and resized by gesture.
- Forms: PDFKit displays and edits widget annotations in `PDFView`; `isForm` comes from the presence of widget annotations.
- Save: `document.write(to: destination)` to a new file; the source file is never opened for writing (A7.3).
- Undo and redo: a command stack over added and removed annotations.
- All attributes use standard PDF annotation types, so the result opens in other readers (A7.2). Interoperability is verified by the file-level checker (section 14).

### 6.7 Memory and threading

PDFKit manages its page cache. The module's own caches (thumbnails, search matches) are bounded and cleared on memory warnings and when the view is destroyed. All file reads, `PDFDocument` creation, search and writes run off the main thread; only view mutation runs on main.

## 7. Android design (`androidx.pdf` and `PdfRenderer`)

The Android design depends on how much of `androidx.pdf` the host can drive. That is unknown until spike S1a (Q1). This section describes the planned design; section 12 gives the contingency.

### 7.1 View

`DocumentView : ExpoView` contains a `FrameLayout` with a generated view id. A `PdfViewerFragment` is added to the current `FragmentActivity` (`appContext.currentActivity`) with `supportFragmentManager.beginTransaction().replace(id, fragment)`; on view detach it is removed (`commitNowAllowingStateLoss`). The fragment's own toolbox and page indicator are hidden if the API allows it (`unverified`; S1a). Fragment hosting inside a Fabric view, view recycling and configuration changes are risk R-A3.

### 7.2 Loading (R1, R3, R9)

1. `source` change creates an `openId` and cancels the previous coroutine job.
2. On `Dispatchers.IO`: file existence and size (`FILE_NOT_FOUND`, `CORRUPT`), `%PDF-` signature (`NOT_A_PDF`).
3. Hand the file to the fragment through its document URI property (`unverified` name and thread rules in beta01).
4. Password: if the fragment's built-in password dialog is the only path, the host cannot supply the password (A3.2) and the S1a checklist fails. The contingency is a host-driven path: open the file with `PdfRenderer` or `PdfRendererPreV` (accepts a password through load parameters, `attributed`: [Android 15 features](https://developer.android.com/about/versions/15/features)) and pass the unlocked document to the viewer.
5. Errors from the fragment's load callback map to `ViewerErrorCode`.

### 7.3 Navigation and state (R2)

- Page and scale events, `goToPage`, insets: the control surface is the S1a checklist; each missing item is recorded with its contingency.
- Thumbnails: `PdfRenderer` renders a page to a `Bitmap` on a single-threaded dispatcher (the class allows only one open page at a time, `attributed`), encoded as JPEG into the module cache folder.
- Outline: `PdfRenderer` exposes outline-related data only on newer API levels (`unverified`); if Android cannot provide an outline on all supported versions, A2.5 fails and the parity rule removes it from both platforms or applies the contingency.

### 7.4 Text (R4)

Search, selection and links use the fragment's capabilities (`attributed`: search and selection exist). Whether search can be started, stepped and counted from the host is the S1a checklist; the contingency is the API 35 `PdfRenderer` search and selection methods through a host-driven text controller.

### 7.5 Markup, forms, signature (R7, R8; phases 3 and 4)

`EditablePdfViewerFragment` provides pen, highlighter, eraser and undo and redo through `androidx.ink`; form filling through `isFormFillingEnabled` (`attributed`, alpha13 release notes). Open questions for S1b: are marks saved as standard PDF annotations; do they work below Android 15; can the host set colors, add text notes and place a signature; can the saved file be written to a host-chosen URI. A "no" on any of these drops the dependent requirement from both platforms (parity), or triggers the contingency.

### 7.6 Memory and threading

All I/O and rendering runs on IO or a bounded rendering dispatcher; the view's coroutine scope is cancelled when React drops the view (A9.5). Leaving the window only pauses the engine, because a list, a sheet or a navigator can detach a view and attach it again. Bitmaps for thumbnails are recycled after encoding. The engine owns page memory; the module only adds bounded caches.

### 7.7 Build

The config plugin adds the `androidx.pdf` dependency, sets `compileSdk` and `minSdk` to the values the library needs (read from its published metadata at Phase 1; `unverified`), and fails the build with a clear message if the host's `minSdk` is lower. A device below the engine's verified floor returns `ENGINE_UNAVAILABLE` or `UNSUPPORTED_FEATURE` and never crashes (A12.4).

## 8. Cross-platform contract

### 8.1 State machine

```
idle --open--> loading --locked--> passwordRequired --unlock ok--> loading
                  |                     |--unlock fail--> passwordRequired (WRONG_PASSWORD)
                  |--success--> ready --source change--> loading
                  |--failure--> error
any state --unmount--> destroyed (all work cancelled)
```

### 8.2 Event rules (checked by the conformance suite)

1. Every event carries an internal `openId`; events from an older `openId` are dropped before reaching JS.
2. Order for a successful open: `onLoad`, then `onFirstPageRendered`, then `onPageChange` for page 0.
3. For a protected file: `onPasswordRequired`, then (after `unlock`) the sequence in rule 2, and `onLoad` is not emitted before the unlock succeeds.
4. `onError` and `onLoad` are mutually exclusive per `openId`.
5. `onSearchResult` is emitted at least once per `search` call, with `done: true` exactly once, and never after `clearSearch` or a new `search`.
6. No event is emitted after unmount.

### 8.3 Error mapping

Each platform maps native errors to the closed set in A9.1 in one function (`ErrorMapper`). A native error that does not map becomes `INTERNAL`; its code and an engine error class name (never a path or content) go to the debug log.

## 9. Threading and lifecycle

- JS thread: only enqueues calls and receives events.
- iOS: a serial utility queue per open for load and find; a concurrent queue for thumbnails; main for view changes.
- Android: a coroutine scope per view (`SupervisorJob`) on `Dispatchers.IO`; a single-threaded dispatcher for `PdfRenderer` access.
- Unmount: cancel the open, cancel any find or save, remove the fragment (Android), set `pdfView.document = nil` (iOS), delete temp files owned by that view, drop caches.
- Background and foreground: no work continues in the background except an in-flight save, which finishes or cancels cleanly.

## 10. Performance design (R11)

### 10.1 Design rules

1. Do no work at import or app launch (A11.8): no static initializers, no module-level engine setup; the engine is touched on the first view or call.
2. Page 1 first: the load path prioritizes making page 1 visible; page count, outline, text-layer check and thumbnails are computed after, off the critical path.
3. Never block the UI thread: all parsing and file I/O is off main; the only main-thread work is view updates.
4. Release what is not visible: rely on the engines' page caches; clear module caches on memory pressure and on destroy.
5. Bounded caches: thumbnails and search results have size caps.
6. Stream, don't batch: search results stream; thumbnails are lazy.

### 10.2 Instrumentation

- `onFirstPageRendered {ms}` per open (A1.3).
- Native signposts: iOS `os_signpost` intervals (`open`, `firstPage`, `search`, `save`); Android `Trace.beginSection` with the same names, so Instruments and Perfetto show identical labels.

### 10.3 Benchmark harness (`bench/`)

- A bench app with scenarios: `open-cold`, `open-warm`, `scroll-to-end-and-back` (scripted at a fixed velocity), `pinch-zoom`, `search-first-match`, `memory-sweep`, `thumbnail-first`, `save-annotated`.
- Each scenario writes a result JSON (device, OS, build, fixture, samples, p50, p90, fps, memory) to a known location; the schema is checked in.
- Device drivers: on Android, Macrobenchmark (frame timing) plus `dumpsys meminfo`; on iOS, an XCUITest target with performance metrics and `xctrace` for memory and frame hitches. Exact setup is `unverified` and is Phase 0 work.
- Baselines live in `bench/baselines/<device>.json`; the gate script compares a run to the baseline and fails on a regression above 10% (A11.9). Runs are manual or on a device farm; they are not part of the default CI.
- Fixtures are generated or sourced without private data; their hashes are recorded.

## 11. Formats and conversion (R5, R6; phase 2)

- PDFs open directly. When the engine reports `NOT_A_PDF`, `prepareDocument` asks native code what the file is (`identify`, by content) and converts it, then the same view opens the copy. PDFs pay nothing for this.
- Photos: native code decodes, turns and scales the picture (12 megapixels at most) and writes a one-page PDF around a JPEG.
- Text, CSV, RTF, DOCX and XLSX: native code reads or unzips the file; TypeScript in `src/convert/` turns it into one HTML page; a hidden web view prints that to PDF (`UIPrintPageRenderer` on iOS, the print adapter on Android). Scripts are off, the network is blocked and a content policy allows only the file's own pictures. Both platforms share the TypeScript, so a file has the same content on both.
- GIF: `GifView`, a second native view. It has to move, so it does not go through the PDF engine.
- Cache: `expo-document-viewer/converted/<hash>.pdf` in the cache folder, keyed by module version, path, size, modification time and format; oldest deleted above 100 MB.
- Limits against memory and time: unzipped size 100 MB, text and table limits as in `docs/api.md`, one minute per conversion.

## 12. Contingency: Android engine

The Android adapter is behind one interface (`PdfEngine`): `open`, `unlock`, `goToPage`, `search`, `selection`, `thumbnail`, `outline`, `save`, plus events. Two implementations are possible:

| | `androidx.pdf` adapter (planned) | `PdfRenderer` adapter (contingency) |
|---|---|---|
| UI | Provided by the library | Built by us: tiled, zoomable, scrolling view |
| Search, selection, links | Library | API 35 `PdfRenderer` methods, and `PdfRendererPreV` on 30 to 34 through the SDK extension (`attributed`) |
| Design fidelity | Limited by what the library exposes | Full |
| Effort | Low | Several weeks |
| Risk | Beta API changes; host cannot drive some features | We own scrolling, zoom and memory |

Decision rule: after S1a, if the `androidx.pdf` adapter passes the checklist, use it. If it fails an item that blocks a requirement, fix it in the adapter if possible; otherwise switch the Android engine to the `PdfRenderer` adapter and record the decision. A commercial Android SDK is the last resort and needs the owner's decision, since it adds cost and a dependency.

## 13. Phase 2 and 3 designs

### 13.1 Text layer for photos and scans (S4)

Recognition on device: Apple's Vision text recognition on iOS and ML Kit text recognition on Android (`attributed`: both exist; the quality and word-position output is verified in S4). The result is written into a PDF as an invisible text layer over the page image. Each platform needs a writer that produces an equivalent text layer. The conformance check extracts the text from the produced PDF and compares it with the recognition output. If the two writers cannot produce equivalent output, the Rust trigger in [architecture.md](architecture.md) fires and a shared writer is built in Rust.

### 13.2 Annotation interoperability check

`conformance/tools/inspect-pdf` reads a saved PDF with an independent library (a PDF parser run in a test script, not shipped) and asserts annotation types, counts, bounds, contents and form field values against expectations. Files annotated on one platform are opened on the other, and the same inspector verifies the result.

## 14. Testing strategy

| Level | Tools | Covers |
|---|---|---|
| TypeScript unit | Jest | API wrappers, converters, event filtering by `openId` |
| Native unit | XCTest, JUnit | `ErrorMapper`, signature sniffing, state machine, cache bounds |
| Conformance | Example app screens driven by Maestro, event traces recorded to JSON, compared with golden traces | Event order and error codes identical on both platforms (section 8.2) |
| File-level | `inspect-pdf` on saved files | Annotation and form interoperability (R7, R8) |
| Fixture walk | Manual, on real devices, spec section 8 | Everything in the edge-case walk |
| Benchmarks | `bench/` | R11 budgets, with the 10% regression gate |
| Accessibility | Manual with VoiceOver and TalkBack, accessibility scanner | R10 |

Parity is a measured metric: the conformance suite lists every requirement, and the release script reports passes per platform; the shipped phase requires 100% on both.

## 15. Build, CI and release

- CI (GitHub Actions): lint, type check, Jest, iOS example build on a macOS runner, Android example build on a Linux runner, native unit tests. Benchmarks and device walks are run manually or on a device farm and recorded in the repo.
- Versioning: semantic versioning, `0.x` until phases 1 and 2 pass their gates; changelog generated from commit history.
- Release: npm with provenance; the README states the supported Expo SDK, React Native, iOS and Android versions.
- The `androidx.pdf` version is pinned exactly; upgrades go through the conformance suite and the benchmarks before release.

## 16. Security and privacy

- Untrusted input: PDFs are parsed by PDFKit and `androidx.pdf`. Their security fixes arrive with the OS on iOS; `androidx.pdf` is bundled with the app, so a fix needs a module update and an app release (`inferred`). The README says so.
- Only `file://` URIs are accepted in v1. The module opens only the path it is given and exposes no way to read other files.
- PDF actions: link and URI actions are delivered as events; launch and remote-go-to actions are ignored. Whether either engine executes PDF JavaScript is `unverified`; Phase 1 tests it with a fixture and records the result.
- Passwords live only in the call stack for the duration of the unlock; they are not stored, logged or put in error messages (A3.3).
- Temp files: module-owned cache folder, random names, deleted when the view is destroyed and on the next launch for leftovers.
- No network access, no analytics SDK. Logs contain codes and engine class names only, never paths, contents or text.

## 17. Observability

The host receives `onError`, `onFirstPageRendered` and `onPageChange` and decides what to record. The module ships an optional debug flag that prints timings and error codes to the platform log. It has no telemetry of its own.

## 18. Risks

| ID | Risk | Effect | Mitigation | Resolved by |
|---|---|---|---|---|
| R-A1 | `androidx.pdf` cannot be driven by the host (search, password, insets, hiding its chrome) | Android fails A2.3, A3.2, A4.1; parity blocks Phase 1 | Contingency adapter (section 12) | S1a |
| R-A2 | Beta API changes | Build breaks on upgrade | Pin the version; adapter interface; conformance gate | Ongoing |
| R-A3 | Fragment hosting inside a Fabric view; view recycling; configuration changes | Crashes, blank view | Dedicated lifecycle tests, manual walk items 6 and 12 | Phase 1 |
| R-A4 | iOS insets depend on PDFKit's internal scroll view | Broken insets on a new iOS | Test on min and current iOS; frame-inset fallback | Phase 1 |
| R-A5 | `onFirstPageRendered` is an approximation on iOS | Metric inaccurate | Calibrate against Instruments signposts | Phase 0 |
| R-A6 | Annotations and forms below Android 15 | Features unavailable on older devices | `UNSUPPORTED_FEATURE`; parity rule; document the floor | S1b |
| R-A7 | Marks not saved as standard annotations on Android | Files differ across platforms | `inspect-pdf`; drop or fix before shipping | S1b |
| R-A8 | Two platform text-layer writers differ | Scan search differs by platform | Equivalence check; Rust trigger | S4 |
| R-A9 | HEIC and HEIF on older Android | Photos fail to open | Test; convert on upload as the host's fallback | Phase 2 |
| R-A10 | Maintaining two native codebases | Slower change | One API, one contract, one conformance suite | Ongoing |
| R-A11 | PDF JavaScript or actions executed by an engine | Security | Fixture test; actions delivered as events only | Phase 1 |

## 19. Traceability

| Requirement | Component | Test | Phase |
|---|---|---|---|
| R1 Open fast | Loader, first-page event, signposts | Bench `open-*`; conformance order | 1 |
| R2 Navigate | Page and scale events, insets, `ThumbnailService`, outline | Conformance; walk items 4, 6, 7 | 1 |
| R3 Passwords | `unlock`, `ErrorMapper` | Conformance with protected fixture | 1 |
| R4 Text | `SearchController`, selection, link delegate | Conformance; bench `search-first-match` | 1 |
| R5 Non-PDF | `src/convert`, native converters | `G-IOS-FORMATS`, `G-ANDROID-FORMATS` | 2 |
| R6 Photos and animated | `ImageDocumentView`; text layer | Walk; S4 | 2, 3 |
| R7 Highlights and notes | `AnnotationWriter`, `inspect-pdf` | File-level; cross-platform open | 3 |
| R8 Forms and signature | `AnnotationWriter`, `inspect-pdf` | File-level; cross-platform open | 4 |
| R9 Failure behavior | `ErrorMapper`, destroy path | Conformance; walk items 2, 12, 13 | 1 |
| R10 Accessibility | Engine accessibility, labels | Manual screen reader run | 1 |
| R11 Performance | Design rules, harness | Bench with the 10% gate | 0 onward |
| R12 Packaging | Config plugin, example app | CI builds; walk item 9 | 1 |

## 20. Decision log

| Decision | Alternatives rejected | Why |
|---|---|---|
| Native engines (option A) | Rust with PDFium (B), hybrid (C) | Fastest route to an accessible, performant viewer; Rust adds no raster speed; revisit by trigger |
| PDFKit on iOS | WebView, PDF.js, `react-native-pdf` | Native, accessible, full feature set |
| `androidx.pdf` on Android | WebView (no PDF renderer on Android), QuickLook or `ACTION_VIEW` (sends the file to another app), `react-native-pdf` (no search or markup) | Google-maintained, covers search, selection, annotations and forms; contingency exists |
| MuPDF | n/a | AGPL or commercial licence |
| Host-drawn chrome | Engine-drawn chrome | Design fidelity; one look on both platforms |
| Conversion on the phone | Converter supplied by the host, third-party service | No server to run and no file leaves the phone; layout is close, not exact |
| Vertical scroll only | Horizontal paging | Conflicts with edge swipe-back gestures |
| Annotated copy as a new file | Edit in place | Original is never modified |

## 21. Open questions

See spec section 13 (Q1 to Q6). The ones that can change this design: Q1 (Android control surface, section 7 and 12), Q2 and Q5 (Android floor and stability), and the Rust trigger in architecture.md.
