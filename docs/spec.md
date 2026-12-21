# Spec

Claim status: `verified` (inspected), `attributed` (source named), `inferred`, `unverified`.

## Rule

Every requirement must pass on **both** iOS and Android at the stated proof level. A feature that works on one platform only is removed from scope until parity exists.

## Formats

PDF renders natively. DOC, DOCX, RTF, ODT, XLS, XLSX, ODS, CSV, PPT, PPTX, ODP, TIFF and TXT are converted to PDF by a pluggable converter the host app supplies (on its own backend, never a third party), then shown in the same viewer. JPG, PNG, HEIC, HEIF and WebP use an image viewer with zoom and pan, with a PDF copy for text and markup. GIF and animated images play and zoom, with no markup or text. The original file is never altered; converted and annotated copies are separate files.

## Engines

- **iOS:** PDFKit. Stable. Covers search, selection, outline, thumbnails, passwords, annotations and form widgets. `attributed` (Apple documentation).
- **Android:** `androidx.pdf` 1.0.0-beta01 (2026-08-26). Search, text selection, passwords, form filling and pen/highlighter annotations. Read and render are backported to minSdk 28; new APIs are marked experimental; behavior of annotations and forms below Android 15 is not stated. `attributed` ([release notes](https://developer.android.com/jetpack/androidx/releases/pdf)).
- **Android platform `PdfRenderer`:** draws page bitmaps only; richer features arrive with API 35. Not used as the primary engine. `attributed`.

## Requirements

### R1. Open fast
- Opens a local `file://` path. Downloading is the app's job.
- Page 1 renders before the rest of the document loads.
- Reports time to first page through an event.

### R2. Navigate
- Pinch and double-tap zoom with min and max scale.
- Page indicator and jump to page; props for insets so the page can sit under or clear of your own header and bar.
- Thumbnails and outline; the outline is absent when the PDF has none.
- Vertical scroll only (horizontal paging conflicts with edge swipe-back).
- Rotation and backgrounding keep page and zoom.

### R3. Passwords
- Prompt before any page renders; wrong-password error with retry; cancel event.
- The password is never logged or included in any event.

### R4. Text
- Search with highlighted matches, count, next and previous.
- Select and copy text.
- Link taps are delivered as events; the module never navigates away on its own.
- A PDF without a text layer reports "no text" instead of an empty result.

### R5. Highlights and notes (phase 2)
- Highlight with colors, text notes, edit and delete.
- Saved to a new file; the original is never modified.
- A file annotated on one platform shows the same marks on the other.

### R6. Forms and signature (phase 3)
- Text, checkbox, radio and dropdown fields.
- A drawn signature that can be placed, moved, resized and removed.
- Saved to a new file; filled values and the signature appear in common PDF readers.

### R7. Non-PDF documents
- The host app supplies a converter: `(file, format) => Promise<pdfUri>`. The viewer never uploads a file itself and never calls a third party.
- Supported inputs: DOC, DOCX, RTF, ODT; XLS, XLSX, ODS, CSV; PPT, PPTX, ODP; multi-page TIFF; TXT. Macro-enabled Office files are not accepted.
- Fidelity the reference converter must meet: text, tables, images, headers, footers and page breaks kept; a missing font falls back to a metric-compatible one without dropping text; every visible spreadsheet sheet appears in order with its name, formulas show saved values, columns are not cut across pages; CSV and TXT encodings and delimiters are detected; presentations give one slide per page without notes.
- States: preparing, ready, failed with retry, and protected file (password-protected Office files are not converted; the password is never handled by the viewer).
- Converted files are separate files; the original is never altered; a converted copy is replaced when the converter version changes.
- Formats the app has not enabled return a typed "unsupported format" error with the file kept for sharing.

### R8. Photos and animated images
- JPG, PNG, HEIC, HEIF and WebP: zoom and pan; HEIC and HEIF open on both platforms; text and markup go through a PDF copy.
- GIF and animated images play and zoom; markup and text controls are absent, not disabled.

### R9. Failure behavior
- Truncated, zero-byte, corrupt and non-PDF files produce a typed error, never a blank view or a crash.
- Events carry platform, size bucket and an error code. They never carry file contents, names or passwords.

### R11. Performance
Performance is a requirement, not a nice-to-have. Budgets are provisional until measured (S2) and are checked on real devices with release builds.
- Time to first page, local file: warm p50 ≤ 1.0 s, p90 ≤ 2.5 s.
- Scroll and pinch zoom: average ≥ 55 fps on a mid-range phone with no frozen frame over 100 ms on a 50-page fixture; the zoomed region is sharp within 250 ms and the old render stays visible meanwhile.
- Memory: added memory on a 50-page, 20 MB scanned fixture ≤ 150 MB on a low-RAM Android phone and ≤ 200 MB on iPhone; pages outside the visible window are released and memory returns to within 10% after scrolling to the end and back.
- Search: first match within 500 ms on a 100-page text PDF; results stream.
- Thumbnails: lazy, strip within 300 ms, never delaying the page.
- Idle and close: no sustained CPU while untouched; closing the view stops all work.
- Package cost: no work at app launch; install-size increase reported per platform (provisional ≤ 8 MB per Android ABI).
- Regression gate: a benchmark suite in the repo runs the fixtures on a documented device matrix; a regression over 10% fails CI release.

### R10. Accessibility
- Text PDFs are readable by VoiceOver and TalkBack; every control has an accessible label; the largest font scale does not break the controls.

## Edge-case walk

Run on a real iPhone and a real Android phone before each phase ships:

1. Password PDF: right, wrong, cancel.
2. Truncated, zero-byte, corrupt, and a non-PDF named `.pdf`.
3. 50-page and 20 MB+ scanned PDFs: first page time, flat memory, smooth scroll.
4. Rotated, landscape and mixed-size pages.
5. An Android device with 16KB memory pages, and a low-RAM device: no crash on mount.
6. Rotate and background mid-render.
7. Insets and swipe-back behavior in a navigation stack.
8. VoiceOver and TalkBack on a text PDF; largest font scale.
9. A build on the New Architecture (Fabric) of the current React Native release.
10. The R11 fixtures run through the benchmark harness on the device matrix, including a memory check after scrolling to the end and back.
11. One converted file per supported format opens and scrolls on both platforms, a wide spreadsheet, a non-Latin CSV and a password-protected Word file included.

## Spikes before phase 2 and 3

- **S1, Android:** `androidx.pdf` on an Android 13/14 device and an Android 15+ device: search, selection, passwords, highlight, notes, form fill, signature, and a marked-up file opened on iOS.
- **S3, conversion fixtures:** run the reference converter on the full fixture set and judge fidelity against R7.
- **S2, baseline:** every R11 budget measured against a WebView and a community library, cold and warm, on both platforms, with the benchmark harness published in the repo so anyone can reproduce the numbers.

Each spike ends in PASS, FAIL or BLOCKED. A FAIL on either platform drops the feature from both.

## Success metrics

| Metric | Target (provisional, `unverified` until S2) |
|---|---|
| Time to first page, local file, warm | p50 ≤ 1.0 s, p90 ≤ 2.5 s |
| Failed opens, excluding cancel | ≤ 1% per platform |
| Crash-free viewer sessions | ≥ 99.9% per platform |
