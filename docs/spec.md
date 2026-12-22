# Specification

Status: **READY_WITH_CONDITIONS**. Phases 0 and 1 can start. Later phases are gated on the spikes in [Spikes](#spikes). Conditions are at the end.

Claim status: `verified` (inspected), `attributed` (source named), `inferred` (reasoned, not tested), `unverified`.

Related: [Solution design (SDD)](sdd.md), [Architecture decision](architecture.md).

## 1. Purpose and decision

One native document viewer for Expo and React Native with the same features and behavior on iOS and Android.

**Decision (2026-12-22): Option A, native engines.** PDFKit on iOS and Jetpack `androidx.pdf` on Android, behind one typed JavaScript API. A Rust core is deferred and revisited only if a trigger in [architecture.md](architecture.md) fires.

**Audience.** Expo and React Native apps first. It is an Expo module, so it also works in bare React Native apps that install `expo-modules-core`. It is not a drop-in library for apps written purely in Swift or Kotlin; the native engine adapters are kept free of Expo and React Native types so native packages can follow if there is demand.

## 2. Principles

1. **Parity.** Every requirement must pass on both iOS and Android at the stated proof level. A feature that works on one platform only is removed from scope until parity exists. The one exception is listed in [Non-goals](#9-non-goals).
2. **On-device and private.** No file, text, path or password is sent to a third party by the module.
3. **Host-owned design.** The host app draws its own page indicator, search bar, thumbnails strip and toolbar. The module exposes state, events and commands, plus insets, so it fits any design system.
4. **Performance is a requirement.** Budgets in R11 are checked on real devices with release builds, and a regression fails the release.
5. **Small, stable API.** The JS API does not leak engine types, so an engine can change underneath without breaking hosts.

## 3. Users and jobs

| User | Job |
|---|---|
| App developer | Show any user document inside the app, fast, with a design that matches the app, without per-platform code |
| End user at a desk or on the go | Open a document now, find a value, copy it, mark it up, fill and return a form |
| End user with varied files | Open a Word, spreadsheet, scan or photo as easily as a PDF |

## 4. Formats

| Format | Shown by | Viewer features | Converted PDF copy |
|---|---|---|---|
| PDF | Native PDF viewer | All of R1 to R4, R7, R8 | not needed |
| DOC, DOCX, RTF, ODT | Native PDF viewer on the converted copy | As PDF | required |
| XLS, XLSX, ODS, CSV | Native PDF viewer on the converted copy | As PDF | required |
| PPT, PPTX, ODP | Native PDF viewer on the converted copy, one slide per page | As PDF | required |
| TIFF (multi-page) | Native PDF viewer on the converted copy | As PDF | required |
| TXT | Native PDF viewer on the converted copy | Search and copy | required |
| JPG, PNG, HEIC, HEIF, WebP | Image viewer (zoom and pan) | R6; text and markup through a PDF copy | required for text and markup |
| GIF, animated images | Image viewer (animated) | Zoom and pan only | not applicable |

Not supported: Apple Pages, Numbers and Keynote (no reliable open converter, `inferred`), and macro-enabled Office files (.docm, .xlsm, .pptm).

The original file is never altered. Converted copies and annotated copies are separate files.

## 5. Engines

- **iOS, PDFKit.** Apple's PDF framework; stable. Search, selection, outline, thumbnails, passwords, annotations and form widgets. `attributed` (Apple documentation).
- **Android, `androidx.pdf` 1.0.0-beta01** (2026-08-26). Search, text selection, passwords, form filling, pen and highlighter annotations. Read and render are backported to minSdk 28; new APIs are marked experimental; behavior of annotations and forms below Android 15 is not stated. `attributed` ([release notes](https://developer.android.com/jetpack/androidx/releases/pdf)).
- **Android platform `PdfRenderer`.** Draws page bitmaps; API 35 adds password, search, selection and annotation APIs, with `PdfRendererPreV` exposing them on API 30 to 34 through an SDK extension. `attributed` ([Android 15 features](https://developer.android.com/about/versions/15/features)). Used for thumbnails and as the contingency engine (see SDD, section 12).

## 6. Requirements

IDs are stable. "Proof" uses the ladder `declared < rendered < interactive < connected < failure-tested < device < production`; every viewer requirement needs `device` on both platforms before release.

### R1. Open fast

*When* the host opens a document, *I want* the first page on screen quickly, *so users* can read without waiting.

- A1.1 The module opens a local `file://` path. Downloading, caching and decryption keys are the host's job.
- A1.2 Page 1 is rendered and shown before the rest of the document finishes loading.
- A1.3 `onFirstPageRendered` reports milliseconds from the open call to the first painted page, per open.
- A1.4 Loading and parsing never block the JS thread or the UI thread.
- A1.5 Opening a second document while one is loading cancels the first; a late result from a cancelled open never reaches the new view.

### R2. Navigate

*When* a document has many pages, *I want* to zoom, jump to a page and see where I am, *so users* can find a section quickly.

- A2.1 Pinch and double-tap zoom, with host-set minimum and maximum scale; the page stays centered when zoomed out.
- A2.2 The module reports the current page and the page count (`onPageChange`), and accepts `goToPage(index)`; the host draws the page indicator.
- A2.3 Insets: `contentInsets {top, bottom, left, right}` let the page scroll under or clear of host chrome. Insets apply on both platforms; the page indicator and any engine-drawn control never overlap host chrome.
- A2.4 Thumbnails: the module returns a thumbnail image for any page at a requested width (`getThumbnail`), generated lazily and cacheable by the host.
- A2.5 Outline: `getOutline()` returns a tree of titles and page indexes; it returns an empty list when the document has none (the host then omits the entry point).
- A2.6 Scrolling is vertical only. Horizontal paging is not offered, so the host's edge swipe-back is never in conflict.
- A2.7 Rotating the device or backgrounding the app keeps the current page and zoom.
- A2.8 Pages of mixed size, landscape and rotated pages display correctly.
- A2.9 The module reports scroll intent (`onScrollIntent {direction, atTop, atEnd}`): once per change of direction after a host-set distance, and on arrival at the top or end. Only the reader's own scrolling counts; `goToPage`, search, zooming and iOS edge bounce do not.
- A2.10 The module reports a single tap on the page (`onTap {x, y}`). Link taps, double taps, long presses, and taps that clear a selection or stop a scroll are not reported.

### R3. Passwords

*When* a PDF needs a password, *I want* the host asked for it, *so users* can open it.

- A3.1 A protected document raises `onPasswordRequired` before any page renders; no page content is shown first.
- A3.2 The host supplies the password with `unlock(password)`; a wrong password raises `onError` with `WRONG_PASSWORD` and allows another attempt.
- A3.3 The password is held in memory only for the call, never written to disk, and never appears in events, logs or error messages.
- A3.4 Cancel is the host's action (it simply unmounts); no event is required.

### R4. Text

*When* users need a value in a document, *I want* search, selection and links, *so they* can use it without retyping.

- A4.1 `search(query)` starts a search; results stream through `onSearchResult {count, index, done}`; every match is highlighted; `nextMatch()` and `previousMatch()` move and scroll to the match; `clearSearch()` removes highlights.
- A4.2 The first match is highlighted within the R11 search budget on a 100-page text PDF; the search never blocks scrolling.
- A4.3 Long-press selects text with the platform's selection handles; `getSelectedText()` returns the selection; `onSelectionChange` reports whether a selection exists. Copy uses the platform's standard copy action.
- A4.4 A link tap raises `onLinkPress {url | pageIndex}`; the module never opens an external URL by itself and never navigates away from the document. Internal links to a page scroll to it.
- A4.5 A document with no text layer reports `hasTextLayer: false` in `onLoad`, so the host can say "no searchable text" instead of showing an empty result.

### R5. Non-PDF documents

*When* the host has a Word, spreadsheet, presentation, RTF, TIFF or text file, *I want* it shown like a PDF, *so users* get one experience for every file.

- A5.1 The host supplies a converter: `(file, format) => Promise<pdfUri>`. The module never uploads a file and never calls a third party.
- A5.2 Inputs: DOC, DOCX, RTF, ODT; XLS, XLSX, ODS, CSV; PPT, PPTX, ODP; multi-page TIFF; TXT. Macro-enabled Office files are rejected.
- A5.3 Fidelity the reference converter must meet: text, tables, images, headers, footers and page breaks kept; a missing font falls back to a metric-compatible one without dropping text; tracked changes show as final text.
- A5.4 Spreadsheets: every visible sheet appears in order with its name as a heading; hidden sheets are omitted; formulas show their last saved values and are never recalculated; columns are not cut across pages; very wide sheets scale to a stated minimum and then paginate with a repeated header row.
- A5.5 CSV and TXT: encoding is detected (UTF-8, UTF-16, common legacy encodings) and non-Latin scripts render correctly; the CSV delimiter is detected; a file over the row limit is cut with a visible "showing first N rows" line.
- A5.6 Presentations: one slide per page, in order; speaker notes omitted; animations not played.
- A5.7 Password-protected Office files are not converted; the converter returns `PROTECTED_FILE`, and the password is never handled by the module.
- A5.8 States: `preparing`, `ready`, `failed` (with retry) and `protected`. The host shows them; the module's `useConverter` helper exposes them.
- A5.9 Converted copies are separate files, replaced when the converter version changes; the old copy is deleted when its replacement is ready.
- A5.10 A format the host has not enabled returns `UNSUPPORTED_FORMAT`, and the host can still offer the original for sharing.
- A5.11 Each format declares a size and page limit; a file over it is refused before conversion.

### R6. Photos and animated images

- A6.1 JPG, PNG, HEIC, HEIF and WebP open with zoom and pan on both platforms.
- A6.2 Text and markup on a photo go through a PDF copy (see R5, Phase 3 text layer).
- A6.3 GIF and animated images play on both platforms and support zoom and pan. Markup, search and text controls are absent, not disabled.

### R7. Highlights and notes

*When* a line matters, *I want* to highlight it and attach a note, *so users* can find it again.

- A7.1 Highlight a selection in a choice of colors; add a text note to a highlight or a page position; edit and delete the user's own marks.
- A7.2 Marks use standard PDF annotation types (Highlight, Text/Note), so other readers show them.
- A7.3 `saveAnnotated(destinationUri)` writes a new file; the original is never modified; saving never blocks scrolling.
- A7.4 A file annotated on one platform shows the same marks on the other; a file annotated here opens correctly in common PDF readers.
- A7.5 Marks are visible and editable again after the app restarts, when the saved copy is reopened.
- A7.6 An undo and redo command exists for the current session.

### R8. Forms and signature

*When* a PDF is a form, *I want* to fill it and add a signature, *so users* can return it without printing.

- A8.1 Text, checkbox, radio and dropdown fields are editable; tab order follows the form.
- A8.2 A drawn signature can be placed, moved, resized and removed before saving.
- A8.3 `saveAnnotated` also writes filled values and the signature into the new file; the original form is never modified.
- A8.4 The result shows the filled values and the signature on both platforms and in common PDF readers.
- A8.5 This is a visual signature. It is not a cryptographic digital signature, and no API or documentation describes it as one.

### R9. Failure behavior

- A9.1 Every failure raises `onError {code, message}` with a code from the closed set: `FILE_NOT_FOUND`, `NOT_A_PDF`, `CORRUPT`, `PASSWORD_REQUIRED`, `WRONG_PASSWORD`, `UNSUPPORTED_FORMAT`, `UNSUPPORTED_FEATURE`, `OUT_OF_MEMORY`, `ENGINE_UNAVAILABLE`, `CANCELLED`, `INTERNAL`.
- A9.2 A truncated, zero-byte, corrupt or mislabeled file produces a typed error, never a blank view or a crash.
- A9.3 `message` never contains file contents, file names, document text or a password. Error and timing events carry platform, engine version, size bucket and the code.
- A9.4 `UNSUPPORTED_FEATURE` is returned for a feature the current device's engine cannot provide (for example annotations on an Android version below the verified floor), so the host can hide the control.
- A9.5 A destroyed view releases its document, bitmaps, temporary files and threads; unmounting during a load, a search or a save does not crash.

### R10. Accessibility

- A10.1 VoiceOver and TalkBack read the text of text-based PDFs.
- A10.2 Every module-drawn control has an accessible label; module-drawn controls are limited to engine-owned UI (selection handles, annotation tools).
- A10.3 At the largest font scale, engine-drawn UI stays usable; host chrome is the host's responsibility, and the example app shows a compliant pattern.
- A10.4 `accessibilityLabel` and `accessibilityHint` props are accepted on the view.

### R11. Performance

Performance is a requirement. Budgets are **provisional and `unverified`** until spike S2 records a baseline; a budget can only be loosened by an explicit, written decision in the repo. All budgets are measured on release builds on real devices.

- A11.1 Time to first page, local file: warm p50 ≤ 1.0 s, p90 ≤ 2.5 s.
- A11.2 Scroll and pinch zoom: average ≥ 55 fps on a mid-range phone with no frame longer than 100 ms on the 50-page fixture; the zoomed region is sharp within 250 ms and the previous render stays visible meanwhile.
- A11.3 Memory: added memory on the 50-page, 20 MB scanned fixture ≤ 150 MB on a low-RAM Android phone and ≤ 200 MB on iPhone; after scrolling to the end and back, memory is within 10% of its value after the first page.
- A11.4 Search: first match within 500 ms on a 100-page text PDF; results stream.
- A11.5 Thumbnails: the first thumbnail returns within 300 ms; thumbnails never delay the page.
- A11.6 Markup save: the UI responds at once to every mark; writing the file takes at most 1 s for the 50-page fixture.
- A11.7 Idle and close: no sustained CPU while the view is untouched; closing the view stops all rendering, search and save work.
- A11.8 Package cost: the module does no work at app launch (loaded on first use); install-size increase is reported per platform and architecture (provisional ceiling 8 MB per Android ABI).
- A11.9 Regression gate: a benchmark suite in the repo runs the fixtures on a documented device matrix; a regression of more than 10% on any budget fails the release.

**Device matrix** (models chosen in Phase 0): an iPhone at the oldest tier supporting the minimum iOS and a current iPhone; an Android phone with 3 GB RAM or less at the lowest supported Android version, a mid-range Android phone and a current flagship.

**Fixtures:** 1-page text PDF; 50-page text PDF; 100-page text PDF; 50-page 20 MB scanned PDF; a wide spreadsheet and a 10 MB DOCX (converted); a password-protected PDF; a corrupt PDF.

**Method:** cold means a freshly launched app with no cached state; warm means the document was opened before. Each case runs at least 20 times; p50 and p90 are reported per device. Tools: Xcode Instruments and MetricKit on iOS; Macrobenchmark and Perfetto on Android (`attributed`: standard platform tooling; exact setup `unverified`).

### R12. Packaging and compatibility

- A12.1 Distributed as an Expo module; works in development builds and EAS builds, not in Expo Go.
- A12.2 Supports the New Architecture (Fabric) of the current Expo and React Native releases; the example app builds on both platforms in CI.
- A12.3 No work at import time and no native initialization until the first view or call.
- A12.4 The Android minSdk and compileSdk the module requires are stated in the README; a device below the verified floor receives `ENGINE_UNAVAILABLE` or `UNSUPPORTED_FEATURE`, never a crash.
- A12.5 Semantic versioning; `0.x` until phases 1 and 2 pass their gates.

## 7. Interface states (the host draws them; the module reports them)

- **Loading:** from open until `onFirstPageRendered`.
- **Password required / wrong password:** `onPasswordRequired`, then `unlock`, then `WRONG_PASSWORD` on a miss.
- **Typical:** page content, host chrome, `onPageChange` and `onScaleChange` updates.
- **Search active:** `onSearchResult` with count and index; `done: true` when complete.
- **No text layer:** `hasTextLayer: false`.
- **Preparing, ready, failed, protected:** conversion states from `useConverter`.
- **Marking:** current tool, undo and redo availability.
- **Error:** a code from the closed set.

## 8. Edge-case walk

Run on a real iPhone and a real Android phone before each phase ships, from a fresh install, forward and back:

1. Password PDF: right, wrong, cancel. Password-protected Word file: protected state.
2. Truncated, zero-byte, corrupt, and a non-PDF named `.pdf`.
3. 50-page and 20 MB+ scanned PDFs: first-page time, flat memory, smooth scroll.
4. Rotated, landscape and mixed-size pages.
5. An Android device with 16KB memory pages, and a low-RAM device: no crash on mount.
6. Rotate and background mid-render: page and zoom kept.
7. Insets and swipe-back in a navigation stack.
8. VoiceOver and TalkBack on a text PDF; largest font scale.
9. A build on the New Architecture of the current React Native release mounts and renders.
10. The R11 fixtures through the benchmark harness on the device matrix, including a memory check after scrolling to the end and back.
11. One converted file per supported format opens and scrolls on both platforms, a wide spreadsheet, a non-Latin CSV and a password-protected Word file included.
12. Unmount during load, search and save: no crash, no leaked work.
13. Open a second document while the first loads: only the second shows.

## 9. Non-goals

- Cryptographic or certified digital signatures.
- Editing a document's original text or pages, merging or splitting PDFs, creating PDFs from scratch.
- Hosting a conversion service.
- Opening a file in a third-party viewer, or sending it to a third-party converter or recognizer.
- Markup on animated images (A6.3). This is the only parity exception, and it applies to both platforms.
- Horizontal page paging.
- Real-time co-annotation between users.
- Rendering engines of our own (see [architecture.md](architecture.md)).

## 10. Phases

| Phase | Content | Requirements | Gate to start | Gate to ship |
|---|---|---|---|---|
| 0 | Benchmark harness, fixtures, device matrix, baselines; the Android control-surface spike (S1a) | R11 | none | Baseline recorded for each budget; S1a result recorded |
| 1 | PDF viewer: open, navigate, passwords, text | R1 to R4, R9 to R12 | Phase 0 | Edge-case walk passes on both platforms; every A11 budget met or waived in writing |
| 2 | Pluggable converter, format matrix, photos and animated images | R5, R6 | S3 | Fixture walk (item 11) passes on both platforms |
| 3 | Photo and scan text layer, then highlights and notes | R6 text, R7 | S1b, S4 | Cross-platform marked-up file check |
| 4 | Forms and signature | R8 | S1b | Cross-platform filled-and-signed file check |

## 11. Success metrics

Targets are provisional until S2 records the baseline.

| Metric | Definition | Target | Instrument | Owner |
|---|---|---|---|---|
| Time to first page, warm | open → first painted page, local file | p50 ≤ 1.0 s, p90 ≤ 2.5 s | `onFirstPageRendered` plus the benchmark harness | Maintainer |
| Scroll smoothness | average fps and frames over 100 ms, 50-page fixture, mid-range phone | ≥ 55 fps, none over 100 ms | Benchmark harness | Maintainer |
| Peak added memory | 50-page scanned fixture | ≤ 150 MB low-RAM Android, ≤ 200 MB iPhone | Benchmark harness | Maintainer |
| Search latency | first match, 100-page text PDF | ≤ 500 ms | Benchmark harness | Maintainer |
| Failed opens | failures ÷ opens, excluding cancel | ≤ 1% per platform | Host app events (`onError`) | Host app |
| Crash-free viewer sessions | sessions with a viewer open and no crash | ≥ 99.9% per platform | Host app crash reporting | Host app |
| Parity | requirements passing on both platforms ÷ requirements in the shipped phase | 100% | Conformance suite (SDD section 14) | Maintainer |

## 12. Spikes

Each ends in PASS, FAIL or BLOCKED. A FAIL on either platform drops the feature from both.

- **S1a, Android control surface (Phase 0).** Can `androidx.pdf` be driven by the host the way R1 to R4 require? Checklist: load from a `file://` path; first-page event and timing; page-change and scale events; `goToPage`; host-supplied insets; hide the engine's own toolbar and page indicator; programmatic search with result count, next and previous; get selected text; intercept link taps; password supplied from the host; thumbnails; outline; unmount during load. Any "no" is recorded with the contingency in SDD section 12.
- **S1b, Android markup (before Phase 3 and 4).** On an Android 13/14 device and an Android 15+ device: highlight, notes, form fill, signature; saved as standard annotations; the file opened on iOS and in a common reader.
- **S2, baseline.** Every R11 budget measured against a WebView and a community library, cold and warm, on both platforms; the harness is published so anyone can reproduce the numbers.
- **S3, conversion fixtures.** The reference converter on the full fixture set, judged against A5.3 to A5.7.
- **S4, photo text.** Recognition with word positions on 10 real documents on both platforms; a searchable PDF copy, with an invisible text layer written the same way on both platforms. If the platform writers cannot produce equivalent output, the Rust trigger in [architecture.md](architecture.md) fires.

## 13. Open questions

| # | Question | Current thinking | Status | What resolves it |
|---|---|---|---|---|
| Q1 | Does `androidx.pdf` expose the control surface host-drawn chrome needs (S1a checklist)? | Unknown; the biggest design risk | `unverified` | S1a |
| Q2 | What is the lowest Android version where annotations and forms work? | Reads from minSdk 28; markup below Android 15 unstated | `unverified` | S1b |
| Q3 | Image viewer: native views or JS (`expo-image` with gesture handler)? | JS first, native only if budgets fail | `inferred` | Phase 2 benchmark |
| Q4 | Which exact devices form the matrix, and what is the minimum Android version? | Chosen from the first host app's install base | `unverified` | Phase 0 |
| Q5 | Is `androidx.pdf` beta stable enough to ship? | Pin the version; wrap behind our API; contingency in SDD section 12 | `inferred` | S1a, S1b, release history |
| Q6 | Where is the reference converter hosted, and who maintains it? | Separate package, out of this repo's runtime | `inferred` | Phase 2 design |

## Verdict

**READY_WITH_CONDITIONS.**

- Phase 0 and Phase 1 can start now.
- Phase 1 ships only if S1a passes, or the contingency path is accepted in writing.
- Phase 2 needs S3. Phases 3 and 4 need S1b and S4.
- Metric targets stay provisional until S2.
