# Findings, deviations, and open items

Updated after Brief 2 evidence regeneration (2026-12-22) against clean source commit `35a5901` (`35a5901f7c25adcd69dee4e6e472141c884ad826`). Every item cites evidence in this repo; nothing is softened or omitted.

## 1. Spike S1a (`androidx.pdf:1.0.0-beta01`) findings

Using `PdfView` + `SandboxedPdfLoader` directly (instead of hosting `PdfViewerFragment` inside a Fabric view) satisfies **12 of 13** S1a checklist items with fresh runtime artifacts under `evidence/`, and **1 item (`outline`) fails on the library itself** (mitigated by the pure-Kotlin contingency parser):

- **FAIL — Outline (`outline`, A2.5):** Neither `androidx.pdf:1.0.0-beta01` (`PdfDocument`, `PdfView`, `PdfViewerFragment`) nor platform `PdfRenderer` exposes PDF outlines/bookmarks.
  - *Contingency applied:* pure-Kotlin `PdfOutlineParser` (`android/src/main/java/expo/modules/documentviewer/engine/PdfOutlineParser.kt`) extracts classic uncompressed `/Catalog -> /Outlines -> /First -> /Next` trees **and** PDF 1.5+ cross-reference streams (`/Type /XRef`, FlateDecode, optional PNG predictors 10–15, `/Prev` chains) plus FlateDecode `/Type /ObjStm` compressed object streams using `java.util.zip.Inflater`.
  - *Observed parity:* On both `links-and-outline.pdf` (3 roots, first `"Chapter 1"`, nested `"Section 2.1"` -> page 3) and deterministic `compressed-outline.pdf` (3 roots, first `"Compressed Ch 1"`, `/A /GoTo` action -> page 2, nested `"Compressed Sec 2.1"` -> page 3), Android matched iOS PDFKit (`evidence/G-IOS-NAV/summary.json`, `evidence/G-ANDROID-NAV/summary.json`).
  - *Remaining limitations:* encrypted PDFs (`/Encrypt` present) return `[]`; non-FlateDecode stream filters (e.g. LZWDecode, ASCII85Decode) are skipped; named destinations (`/Dest (name)` via `/Names /Dests` tree) are not resolved (default page 0).
- **PASS — Host-supplied insets (`host-supplied-insets`, A2.3):** Runtime measurement of `contentInsets.top = 120` vs `0` on `single-page.pdf` shifted the PDF page header bar from `Y=608px` to `Y=923px`, a measured shift of **315 px** (expected `120dp * 2.625 = 315px`, `evidence/G-S1A/insets-measurement.json`).
- **PASS — Get selected text (`get-selected-text`, A4.3):** Runtime long-press over `"EDV_SINGLE_PAGE_OK"` at `(432, 1006)` on `1080x2400` triggered `onSelectionChange(hasSelection=true)` and `getSelectedText()` returned `"EDV_SINGLE_PAGE_OK"` (18 chars), with the native Copy / Select all menu visible (`evidence/G-S1A/selection-trace.json`, `evidence/G-S1A/selection.png`).
- **PASS (with caveat) — Hide engine chrome (`hide-engine-chrome`, Principle 3):** At rest (`evidence/G-ANDROID-OPEN/screenshot.png`) no engine toolbar, toolbox FAB, or fast-scroll thumb renders. *Caveat:* during programmatic GoTo scroll in `evidence/G-ANDROID-LINKS/screenshot.png`, `androidx.pdf` briefly rendered a small `"3 / 5"` page-number label along the right edge (`evidence/G-S1A/hide-chrome-check.json`).
- **Evidence:** `evidence/G-S1A/s1a-checklist.json` (13 items: PASS=12, FAIL=1, BLOCKED=0; every PASS/FAIL row cites a hashed, fresh runtime artifact under `evidence/<gate>/`).

## 2. Real engine, harness, & SDK quirks encountered and resolved

1. **`androidx.pdf:1.0.0-beta01` requires `compileSdk >= 36` with `compileSdkExtension >= 19` and AGP `>= 8.9.1`** (Expo SDK 58 precompiled modules require `compileSdk = 37`). Handled in `plugin/withExpoDocumentViewer.js` and `android/build.gradle`.
2. **`PdfView.setHighlights(emptyList())` throws `IllegalStateException` when `pdfView.pdfDocument == null`.** Guarded in `AndroidPdfEngine.kt`.
3. **iOS PDFKit emits `PDFViewPageChanged` and `PDFViewScaleChanged` synchronously during `pdfView.document = doc`.** Guarded with `isAttachingDocument` and `waitingForFirstPage` in `PdfKitEngine.swift`.
4. **React Native synthetic event metadata (`target`, `timeStamp`) leaked into JS callbacks.** Fixed in `src/DocumentView.tsx` by explicitly forwarding only documented API fields.
5. **CoreGraphics/AppKit split underscored token `QUARTZ_NEEDLE_9847` across lines.** Fixture uses `QUARTZNEEDLE`; both engines find all 3 matches on pages 6, 22, and 44.
6. **Android `PdfView` does not visually stroke link annotation border rectangles**, though both external and internal hit targets work (`evidence/G-ANDROID-LINKS/trace.json`).
7. **Android `PdfView` ignores `caseSensitive` flag in `PdfDocument.searchDocument`** (`androidx.pdf` does not expose a case-sensitivity parameter).
8. **[Brief 2] iOS `PdfKitEngine` missed internal GoTo link taps for two reasons:**
   - `annotation.type` in PDFKit is `"Link"` (no leading slash), whereas `PDFAnnotationSubtype.link.rawValue` is `"/Link"`, so equality was always `false`. (The same bug existed for `Widget`/`/Widget` in `isForm`.)
   - PDFKit jumped to page 4 before `handleTap` ran at `.ended`, so `pdfView.page(for:)` hit the destination page instead of page 1.
   - *Fix:* resolve GoTo link actions at touch-down in `gestureRecognizer(_:shouldReceive:)` and compare against both `"Link"` and `PDFAnnotationSubtype.link.rawValue`; leave external URL links solely to `pdfViewWillClick(onLink:with:)` to prevent duplicate emissions.
9. **[Brief 2] Android `AndroidPdfEngine` internal link tap race:** captured `pendingTapPdfPoint` in `onDown` before `PdfView` could scroll on a GoTo link.
10. **[Brief 2] `OpenEventGate` allowed a stale `openId=1` event through during rapid source switch** because `markSourceChanged()` reset `activeOpenId = null` without advancing a `minOpenId` floor (and `run-all-gates.mjs` had not rebuilt `build/` before starting Metro). *Fix:* track `minOpenId` in `OpenEventGate` (initialized to `1` in `DocumentView.tsx`), add unit regression test (Jest 11/11), and run `npm run build` inside `scripts/run-all-gates.mjs`.
11. **[Brief 2] Android emulator boot timed out under low disk (~1.9G free) with a stale 2.5G `default_boot` RAM snapshot.** Removed the stale AVD snapshot and added `-no-snapshot` to `scripts/run-all-gates.mjs`.
12. **[Brief 2] Maestro iOS `visible: "READY_FOR_TAP"` failed** because `accessibilityLabel="edv-scenario-status"` replaced the text node label in iOS 26.4 accessibility output. Switched `run-ios-gates.mjs` to two Maestro tap flows with trace-file polling.

## 3. Environment & tooling

- **Android SDK:** `/opt/homebrew/share/android-commandlinetools` (`edv-api36`, API 36 arm64).
- **iOS Simulator:** `3D3EA7B1-31C6-489A-A6B8-2E9C7DB7CD97` (iPhone 17, iOS 26.4).
- **JDK 17:** `/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home`.
- **Android Gradle daemon quirk:** built reliably with `-Pkotlin.compiler.execution.strategy=in-process`.
- **Clean-tree runner:** `node scripts/run-all-gates.mjs` refuses to run on a dirty source tree, rebuilds `build/`, executes `G-TS`, real `xcodebuild` (`G-BUILD-IOS`), real `./gradlew assembleDebug` (`G-BUILD-ANDROID`), all iOS and Android gates, `G-S1A`, `G-BENCH-SMOKE`, `G-PARITY-TRACE`, `G-SELFTEST` (14/14 tamper cases), regenerates `evidence/MANIFEST.json`, and runs `node scripts/verify.mjs`.
- **Verifier extension requests:** pending owner review in [docs/verifier-requests.md](verifier-requests.md) (compressed outline assertions, cross-platform summary comparisons, and `hasTextLayerByFixture` assertions).
- **Native unit tests (XCTest, JUnit):** Not created in this run; JS unit tests (Jest 11/11) cover `OpenEventGate`, `stripOpenId`, `normalizeErrorCode`, `getDocumentInfo`, and `getThumbnail`.

## 4. Unmet requirements / `NOT_RUN` gates

From `evidence/REPORT.md` (simulator and emulator runs cap at proof level `interactive`):

| Gate | Status | Reason |
|---|---|---|
| `G-DEVICE-IOS` | `NOT_RUN` | No physical iPhone attached in this run; simulator max proof is interactive. |
| `G-DEVICE-ANDROID` | `NOT_RUN` | No physical Android device attached in this run; emulator max proof is interactive. |
| `G-A11Y-SCREENREADER` | `NOT_RUN` | VoiceOver/TalkBack speech and focus order cannot be asserted reliably in headless simulator/emulator runs. |
| `G-SELECTION-COPY` | `NOT_RUN` | Long-press selection handle drag and system copy menu require manual or physical-device interaction; labels/API are wired. |

## 5. Additional gaps & Phase 1 notes

- **Benchmarks (`G-BENCH-SMOKE`, `environment: "emulated"`, debug build, commit `35a5901`):** `pinch-zoom` fps and `memoryMb` are `null`. **Do not compare emulated debug numbers with R11 device budgets.**
  - iOS Simulator (iPhone 17, OS 26.4.1, debug): `open-cold` 10.81 ms, `open-warm` p50 4.85 ms (p90 6.32 ms), `scroll-to-end-and-back` 659 ms, `search-first-match` (100p) 6 ms, `memory-sweep` 22 ms, `thumbnail-first` 15 ms.
  - Android Emulator (API 36 arm64, debug): `open-cold` 292.66 ms, `open-warm` p50 272.15 ms (p90 417.73 ms), `scroll-to-end-and-back` 666 ms, `search-first-match` (100p) 18 ms, `memory-sweep` 66 ms, `thumbnail-first` 25 ms.
- **Text-layer flag (`no-text.pdf` vs `single-page.pdf`):** recorded in `evidence/G-IOS-OPEN/trace.json` and `evidence/G-ANDROID-OPEN/trace.json` (`single-page.pdf: true`, `no-text.pdf: false` on both). Verifier assertion requested in `docs/verifier-requests.md`.
- **Parity summaries (`errors`, `search`, `navigation`):** normalized `summary.json` files emitted under both platforms and verified equal by `scripts/run-parity.mjs` (`evidence/G-PARITY-TRACE/parity-summary.json`). Verifier assertion requested in `docs/verifier-requests.md`.
- **Not yet tested:** PDF JavaScript execution check (SDD R-A11), rotation/background state preservation (A2.7), mixed-size visual inspection (A2.8), Android 16 KB page-size check, Android API 28–34 runtime check (only API 36 emulator tested), and encrypted-PDF outlines on Android.
- **Phase 2+ (converter, image viewer, markup, forms, Rust, npm publish):** Out of scope for this run.

## 6. Found while recording the README demo

No gate caught these: the events were right and the screen was wrong. All are fixed, and `G-IOS-VIEWPORT` and `G-ANDROID-VIEWPORT` now measure the screenshots. The old iOS engine fails the new gate.

| Platform | Problem | Fix | Checked by |
|---|---|---|---|
| iOS | `nextMatch()` scrolled past the match | Scroll offset is computed from the match and the insets, not with `PDFView.go(to:)` | viewport gate |
| iOS | `contentInsets.top` not applied at open | Same offset helper on the first page | viewport gate |
| iOS, Android | `goToPage(page, animated)` always jumped | Own 0.35 s animation; long jumps start near the target | recording, by eye |
| Android | `goToPage` centered the page, and reported the page before it | Page top is aligned to the inset; pages only behind the header are not "current" | viewport gate |
| Android | Highlights rendered dark olive | Opaque colors, because `PdfView` multiplies them onto the page | viewport gate (current match) |
| iOS | Current match kept its old color when the next one was on the same page (`PDFView` skips the redraw) | Highlights are cleared and set again as new selections | viewport gate |
| Android | The engine's "3 / 6" label showed while scrolling | Label is moved off screen | screenshots, by eye |

A document shorter than the screen is centered by PDFKit in the space the insets leave, so on iOS `contentInsets.top` moves it by half the inset. On Android it moves by the full inset.

## 7. Found while testing the npm package in a new app

The config plugin wrote `android.compileSdkVersion=36` by default, which is lower than the 37 that Expo SDK 58's own modules need, so a new app that followed the README did not build on Android. The example hid it by passing `compileSdkVersion: 37`. The plugin now leaves Expo's version alone unless the app pins a lower one, and the example uses the plugin without options, as the README says.

## 8. Found while adding scroll intent and taps

- **iOS, `onScaleChange` was silent for a double tap.** `PDFView` zooms on a double tap but posts no `PDFViewScaleChanged` for it. This is in 0.1.0. The engine now also watches its scroll view's zoom, and `G-IOS-CHROME` fails unless double taps report a zoom in and back out.
- **Android ignores a second tap within 40 ms.** Maestro's real gap between taps is about 100 ms shorter than its `delay` there, so a 120 ms delay sometimes arrives as one single tap. The gate uses 250 ms. A finger is slower than either.
- **Open, not reproduced: one blank page on Android.** In the gate run for 0.2.0, `G-ANDROID-OPEN` failed once: every event arrived, but the page area was still white in the screenshot. 41 more opens (idle, under CPU load, and after a fresh install) all drew the page, and the recorded evidence is from a re-run of that gate on the same commit. Cause unknown; seen only on the software-rendered emulator.
- **Android `onFirstPageRendered` can be early.** If `PdfView` has not reported its first content 400 ms after loading, a fallback timer sends the event anyway, so a slow device may get it before the page is drawn.

## 9. Found while adding Word, Excel, photos and text

- **Android stalled on some documents.** The print resolution was 300 dpi, but WebView reads margins in dots and writes them as points, so margins came out four times too large and a Word file with wide margins had no room left for text. At 72 dpi a dot is a point.
- **Android search found nothing in short text files.** WebView writes each letter as its own object, and PDFium then took a page with a few short lines for vertical writing. An unseen character at the foot of each page settles it. It is drawn last, because Android stops reading a page's text at a character it cannot name.
- **iOS drew no table lines.** In a joined table, WebKit rounds a border under 1px down to nothing.
- **Excel words broke across lines in narrow columns**, which hid them from search. Columns now grow to their longest word.
- **Android gave up on a large workbook** (160,000 cells, cut to 50,000) after 60 seconds, and took 18 seconds for 2 MB of text. Laying out one long table or text block costs far more than twice as much for twice the length. Drawn as blocks of 100 rows or lines, they open in 5.6 and 3.9 seconds on the emulator. Reading a workbook that size still blocks JavaScript for about a second.
