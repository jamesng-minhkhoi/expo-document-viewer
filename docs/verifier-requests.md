# Verifier Requests

Per the owner's rule, `scripts/verify.mjs` and `scripts/lib/sourcetree.mjs` were not modified during Brief 2. The following assertions are requested for the owner to add to `scripts/verify.mjs`.

## 1. Compressed outline fixture (`compressed-outline.pdf`)

- **Gates:** `G-IOS-NAV`, `G-ANDROID-NAV`
- **Artifact path:** `evidence/<gate>/trace.json`
- **Artifact shape:**
  ```json
  {
    "compressedOutlineRoots": 3,
    "compressedOutlineFirstTitle": "Compressed Ch 1",
    "compressedOutline": [
      { "title": "Compressed Ch 1", "page": 0, "children": [] },
      { "title": "Compressed Ch 2", "page": 2, "children": [{ "title": "Compressed Sec 2.1", "page": 3, "children": [] }] },
      { "title": "Compressed Ch 3", "page": 3, "children": [] }
    ]
  }
  ```
- **Requested assertion:** Verify `compressedOutlineRoots === 3`, `compressedOutlineFirstTitle === 'Compressed Ch 1'`, and `compressedOutline[1].children[0].page === 3` (matching `conformance/fixtures/manifest.json`).

## 2. Normalized cross-platform parity summaries

- **Gate:** `G-PARITY-TRACE`
- **Artifact paths:**
  - `evidence/G-IOS-ERRORS/summary.json` and `evidence/G-ANDROID-ERRORS/summary.json`
  - `evidence/G-IOS-SEARCH/summary.json` and `evidence/G-ANDROID-SEARCH/summary.json`
  - `evidence/G-IOS-NAV/summary.json` and `evidence/G-ANDROID-NAV/summary.json`
- **Artifact shapes:**
  - Errors: `{ "corrupt": string, "zeroByte": string, "notAPdf": string, "missing": string }`
  - Search: `{ "knownCount": number, "absentCount": number, "nextMatchFrom": number, "nextMatchTo": number, "afterClear": number }`
  - Navigation: `{ "goToPageResult": number, "outlineRoots": number, "outlineFirstTitle": string, "compressedOutlineRoots": number, "compressedOutlineFirstTitle": string, "thumbnailWidth": number, "thumbnailHeight": number }`
- **Requested assertion:** Verify each pair of `summary.json` files is verified in `MANIFEST.json`, that the upstream gate `run.json` is fresh, and that iOS and Android objects are deeply equal for errors, search, and navigation.

## 3. Text-layer flag (`no-text.pdf` vs `single-page.pdf`)

- **Gates:** `G-IOS-OPEN`, `G-ANDROID-OPEN`, and `G-PARITY-TRACE`
- **Artifact path:** `evidence/<gate>/trace.json`
- **Artifact shape:**
  ```json
  {
    "hasTextLayerByFixture": {
      "single-page.pdf": true,
      "no-text.pdf": false
    }
  }
  ```
- **Requested assertion:** Verify `hasTextLayerByFixture['single-page.pdf'] === true` and `hasTextLayerByFixture['no-text.pdf'] === false` on both platforms, and that `G-PARITY-TRACE` asserts equality between them.
