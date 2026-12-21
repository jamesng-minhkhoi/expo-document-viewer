# Architecture decision

Decision record for the engine, the Rust question and the audience. Nothing here has been benchmarked: every comparison is an estimate (`inferred`) unless a source is linked. Requirements are in [spec.md](spec.md); the design is in [sdd.md](sdd.md).

## Decision 1: engine (accepted 2026-12-22)

**Option A, native engines.** PDFKit on iOS and Jetpack `androidx.pdf` on Android, behind one typed JavaScript API.

| Option | Engines | Where Rust is used | Verdict |
|---|---|---|---|
| **A. Native engines** | PDFKit, `androidx.pdf` | Nowhere | **Chosen** |
| B. One engine everywhere | PDFium on both platforms driven from a Rust core, drawing tiles into native views | The whole core | Not chosen |
| C. Hybrid | A for display, Rust for shared non-UI work | Annotation writing, text layer, sniffing | Deferred; see triggers |

Why A:

- **Rendering speed is not where the options differ.** PDFKit is Apple's engine and PDFium is Chromium's optimized C++ engine; a Rust wrapper such as [`pdfium-render`](https://docs.rs/pdfium-render/latest/pdfium_render/) calls the same C++ and adds no raster speed. The large wins (streamed download, lazy tiles, caching, releasing off-screen pages) apply in any language. `inferred`.
- **A is the cheapest route to an accessible viewer.** Selection handles, VoiceOver and TalkBack, and annotation UI come with the engines. Option B would require building them. `inferred`.
- **A pure-Rust renderer is not ready to be the primary engine.** `hayro` is the strongest, but reports conflict: [faster than PDFium on some larger pages but about 4x the memory on a heavy JPEG scan](https://github.com/OpenAEC-Foundation/open-pdf-studio/pull/628), and [slower on very heavy pages](https://github.com/DiddyDevs/diddy/pull/597). [One project calls it experimental](https://github.com/iamngoni/kanso/issues/43). There is no independent benchmark. `attributed`, anecdotal.
- **MuPDF is AGPL or commercial**, which [several projects ruled out](https://github.com/iamngoni/kanso/issues/43).
- **Rejected alternatives:** WebView (slow start; Android's WebView has no built-in PDF renderer), `react-native-pdf` (no search, selection or annotations), QuickLook or `ACTION_VIEW` (hands the file to another app), PDF.js in a WebView (slower).

### Estimated differences (not measured)

| Metric | A: native | B: Rust + PDFium | Confidence |
|---|---|---|---|
| Raw rasterization | Baseline | About the same, within roughly ±30% | Medium |
| Time to first page | Fast, native view | Could beat A with a tuned tile pipeline; a naive first version would be slower | Low |
| Scroll and zoom | Good out of the box | Highest ceiling, after building a tile cache | Low |
| Memory | Managed by the engines | Controllable, but eviction is ours to write | Low |
| Install size | iOS +0; Android: unknown | Likely +3 to 6 MB per Android ABI (desktop PDFium packages are [about 3 MB compressed](https://anaconda.org/bblanchon/pdfium-binaries/files/manage); mobile unverified) | Low |
| Build effort | Weeks | Months | Medium |

### Triggers to revisit Rust

Rust returns as option C, for a shared core of non-UI code only, if any of these happens:

1. **Text-layer parity (spike S4).** The iOS and Android writers cannot produce equivalent invisible text layers for scans.
2. **Annotation parity (spike S1b).** Annotations saved on the two platforms differ in ways other readers show, and a shared writer is the cleanest fix.
3. **Android control surface (spike S1a).** `androidx.pdf` fails the checklist and the contingency adapter would need more than a thin wrapper.

A move to option B (Rust and PDFium as the renderer) needs a measured win over A on the R11 budgets on real devices, plus an accessibility pass. Neither exists today.

Bridging, when needed: [`uniffi-bindgen-react-native`](https://github.com/jhugman/uniffi-bindgen-react-native) generates a JSI Turbo Module from Rust (whether it works inside an Expo module is `unverified`); the conventional route is UniFFI's Swift and Kotlin bindings called from the Expo module (`inferred`).

## Decision 2: audience (accepted 2026-12-22)

**Expo and React Native apps first.** The package is an Expo module with a typed JS API. It also works in bare React Native apps that have installed `expo-modules-core`. It is **not** a drop-in library for apps written purely in Swift or Kotlin.

Keep the door open at low cost:

- The engine adapters (`PdfEngine` in SDD section 12) and services take no Expo or React Native types. They are plain Swift and Kotlin.
- The Expo view, event emission and JS bindings are a thin layer over those adapters.
- If there is demand, the native cores can be published later as a Swift package and an Android library, with the Expo module depending on them.

What a Swift or Kotlin developer would gain from this project is smaller than what an Expo developer gains: they can already use PDFKit and `androidx.pdf` directly. The extra value for them would be the host-driven chrome contract, the converter interface, the shared annotation-writing checks and the benchmark harness. That is why native packages wait for demand.

## Open items

- The exact Android control surface of `androidx.pdf` (Q1, S1a).
- Android install size and the lowest Android version where annotations and forms work (Q2, S1b).
- Whether a native-only distribution is worth publishing (decide after Phase 1).
