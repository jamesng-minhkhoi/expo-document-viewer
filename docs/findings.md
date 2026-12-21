# Findings, deviations, and open items

Recorded during the Phase 0 / Phase 1 build run (2026-12-22). Every item cites evidence in this repo; nothing is softened or omitted.

## 1. Spike S1a (`androidx.pdf:1.0.0-beta01`) findings

Bytecode inspection of `androidx.pdf:1.0.0-beta01` (`pdf-viewer-fragment`, `pdf-viewer`, `pdf-document-service`, `pdf-core`) and runtime testing on the Android API 36 arm64 emulator (`edv-api36`) showed that **using `PdfView` + `SandboxedPdfLoader` directly** (instead of hosting `PdfViewerFragment` inside a Fabric view) satisfies **12 of 13** S1a checklist items natively, avoiding fragment-hosting risk (SDD R-A3) altogether.

- **FAIL — Outline (`outline`, A2.5):** Neither `androidx.pdf:1.0.0-beta01` (`PdfDocument`, `PdfView`, `PdfViewerFragment`) nor platform `PdfRenderer` exposes PDF outlines/bookmarks.
  - *Contingency applied:* pure-Kotlin `PdfOutlineParser` (`android/src/main/java/expo/modules/documentviewer/engine/PdfOutlineParser.kt`) parses standard uncompressed `/Catalog -> /Outlines -> /First -> /Next` trees with zero third-party dependencies. It passed `G-ANDROID-NAV` on `links-and-outline.pdf`.
  - *Known limitation:* encrypted PDFs and PDFs whose catalog/outline objects reside inside compressed `/ObjStm` streams currently return `[]` on Android (iOS PDFKit handles all of them). This is a parity gap for encrypted/compressed-object PDFs that should be resolved before GA.
- **Evidence:** `evidence/G-S1A/s1a-checklist.json`, `evidence/G-ANDROID-NAV/trace.json`.

## 2. Real engine & SDK quirks encountered and resolved

1. **`androidx.pdf:1.0.0-beta01` requires `compileSdk >= 36` with `compileSdkExtension >= 19` and AGP `>= 8.9.1`** (from `META-INF/com/android/build/gradle/aar-metadata.properties`).
   - Expo SDK 58's precompiled Android modules additionally require `compileSdk = 37`, so the initial config plugin value of `36` caused `:expo:checkDebugAarMetadata` to fail. Fixed in `plugin/withExpoDocumentViewer.js` (only raises `compileSdkVersion`/`minSdkVersion`, never downgrades) and `android/build.gradle` (follows host `compileSdk >= 36`, adding `compileSdkExtension 19` when host is 36).
   - *Evidence:* `evidence/G-BUILD-ANDROID/output.log`.
2. **`PdfView.setHighlights(emptyList())` throws `IllegalStateException: Can't highlightAreas without PdfDocument`** when called while `pdfView.pdfDocument == null` (during `open()` reset or teardown).
   - Fixed by guarding `pdfView.setHighlights(emptyList())` with `pdfView.pdfDocument != null`.
3. **iOS PDFKit emits `PDFViewPageChanged` and `PDFViewScaleChanged` synchronously during `pdfView.document = doc`**, before `onLoad` was emitted.
   - Caught by `G-IOS-OPEN` trace check. Fixed with `isAttachingDocument` and `waitingForFirstPage` guards in `ios/Engine/PdfKitEngine.swift`.
4. **React Native synthetic event metadata (`target`, `timeStamp`) leaked into JS callbacks** when using `{ ...event.nativeEvent }` spread.
   - Fixed in `src/DocumentView.tsx` by explicitly forwarding only documented API fields.
5. **CoreGraphics/AppKit split underscored search token `QUARTZ_NEEDLE_9847`** across text-extraction lines (`QUARTZ_\nNEEDLE\n_\n9847`), causing PDFKit to return 0 matches.
   - Switched the fixture search token to `QUARTZNEEDLE`; both PDFKit and `androidx.pdf` returned all 3 matches on pages 6, 22, and 44.
6. **Android `PdfView` does not visually stroke link annotation border rectangles** (seen in `evidence/G-ANDROID-LINKS/screenshot.png`), although the hit target is active and fires `LinkClickListener` (`onLinkPress { url: "https://example.com/edv-test" }`).
7. **Android `PdfView` ignores `caseSensitive` flag in `PdfDocument.searchDocument`** (`androidx.pdf` does not expose a case-sensitivity parameter on `searchDocument`). Documented as a minor parity gap; phase 1 conformance uses an uppercase token.

## 3. Environment & tooling

- **Android SDK installed** at `/opt/homebrew/share/android-commandlinetools` (`platform-tools`, `emulator`, `build-tools;36.0.0`, `platforms;android-36`, `platforms;android-36-ext19`, `platforms;android-37.0`, `ndk;27.1.12297006`, `cmake;3.22.1`, `system-images;android-36;google_apis;arm64-v8a`). Total size: **9.0 GB** (within the 12 GB budget).
- **JDK 17** installed via Homebrew (`openjdk@17`) because Gradle/AGP needed Java 17 alongside system Java 25.
- **Full install log:** `evidence/G-ENV/android-install.log`.
- **Android Gradle daemon quirk:** First Gradle run threw `org/jetbrains/kotlin/util/UtilKt` under the Kotlin daemon on Gradle 9.4.1; running with `-Pkotlin.compiler.execution.strategy=in-process` built reliably.
- **Native unit tests (XCTest, JUnit):** Not created in this run; JS unit tests (Jest 10/10) cover `OpenEventGate`, `stripOpenId`, `normalizeErrorCode`, `getDocumentInfo`, and `getThumbnail`.

## 4. Unmet requirements / `NOT_RUN` gates

Per the verification rules, simulator and emulator runs cap at proof level `interactive`:

| Gate | Status | Reason |
|---|---|---|
| `G-DEVICE-IOS` | `NOT_RUN` | No physical iPhone attached; R11 budgets cannot be verified on simulator. |
| `G-DEVICE-ANDROID` | `NOT_RUN` | No physical Android device attached; R11 budgets cannot be verified on emulator. |
| `G-A11Y-SCREENREADER` | `NOT_RUN` | VoiceOver and TalkBack speech/focus order (A10.1) require manual/device verification. Labels/hints (A10.4) are wired on both platforms. |
| `G-SELECTION-COPY` | `NOT_RUN` | Long-press selection handles and system copy menu (A4.3) were not driven automatically; `getSelectedText()` and `onSelectionChange` are wired on both platforms. |

## 5. Additional gaps & Phase 1 edge cases not yet run

- **Internal GoTo link tap:** Both `G-IOS-LINKS` and `G-ANDROID-LINKS` tapped and verified the **external URL** link (`https://example.com/edv-test`) with `moduleOpenedExternal: false`. The green internal GoTo link tap (`page: 3`) was wired on both platforms (`handleTap` on iOS, `GestureDetector` + `getPageLinks` on Android) but not separately tapped in automation.
- **PDF JavaScript execution check (SDD R-A11):** Not yet tested with a malicious JS fixture.
- **Rotation/background state preservation (A2.7), mixed-size visual inspection (A2.8), `no-text.pdf` (`hasTextLayer: false`, A4.5), and `contentInsets` overlap walk (A2.3):** Implemented in native code and fixture set exists; not yet covered by automated gates.
- **Benchmarks (`G-BENCH-SMOKE`):** Recorded **emulated, debug-build** smoke timings only (`environment: "emulated"`). `pinch-zoom` fps and `memoryMb` are `null` because headless emulator/simulator runs do not measure real display refresh or physical RSS budgets. **Do not compare emulated numbers with R11 device budgets.**
  - iOS Simulator (iPhone 17, debug): `open-cold` 17.76 ms, `open-warm` p50 4.28 ms, `search-first-match` (100p) 5 ms, `thumbnail-first` 5 ms.
  - Android Emulator (API 36 arm64, debug): `open-cold` 1394.23 ms, `open-warm` p50 1114.88 ms, `search-first-match` (100p) 56 ms, `thumbnail-first` 66 ms.
- **Android 16 KB memory page check & Android 28–34 runtime check:** Only tested on API 36 arm64 emulator (`minSdk 28` is declared, not runtime-tested on API 28–34).
- **Phase 2+ (converter, image viewer, markup, forms, Rust, npm publish):** Out of scope for this run.
