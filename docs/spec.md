# Spec

Claim status: `verified` (inspected), `attributed` (source named), `inferred`, `unverified`.

## Rule

Every requirement must pass on **both** iOS and Android at the stated proof level. A feature that works on one platform only is removed from scope until parity exists.

## Formats

PDF renders natively. DOC, DOCX, RTF, XLSX, CSV, TIFF and TXT are converted to PDF by a pluggable converter the host app supplies (on its own backend, never a third party), then shown in the same viewer. JPG, PNG, HEIC, HEIF and WebP use an image viewer with zoom and pan, with a PDF copy for text and markup. GIF and animated images play and zoom, with no markup or text. The original file is never altered; converted and annotated copies are separate files.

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

### R7. Failure behavior
- Truncated, zero-byte, corrupt and non-PDF files produce a typed error, never a blank view or a crash.
- Events carry platform, size bucket and an error code. They never carry file contents, names or passwords.

### R8. Accessibility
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

## Spikes before phase 2 and 3

- **S1, Android:** `androidx.pdf` on an Android 13/14 device and an Android 15+ device: search, selection, passwords, highlight, notes, form fill, signature, and a marked-up file opened on iOS.
- **S2, baseline:** time to first page against a WebView and a community library, cold and warm, on both platforms.

Each spike ends in PASS, FAIL or BLOCKED. A FAIL on either platform drops the feature from both.

## Success metrics

| Metric | Target (provisional, `unverified` until S2) |
|---|---|
| Time to first page, local file, warm | p50 ≤ 1.0 s, p90 ≤ 2.5 s |
| Failed opens, excluding cancel | ≤ 1% per platform |
| Crash-free viewer sessions | ≥ 99.9% per platform |
