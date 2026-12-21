# API

The exact types are in [`src/types.ts`](../src/types.ts).

## `<DocumentView />` props

| Prop | Type | Notes |
|---|---|---|
| `source` | `{ uri: string }` | A local `file://` URI. Downloading is your job. |
| `initialPage` | `number` | Zero-based. |
| `contentInsets` | `{ top, bottom, left, right }` | Let pages scroll under or clear of your own header and bar. |
| `minScale`, `maxScale` | `number` | Zoom limits. |
| `accessibilityLabel`, `accessibilityHint` | `string` | Forwarded to the native view. |
| `style` | `StyleProp<ViewStyle>` | |

## Events

| Event | Payload | When |
|---|---|---|
| `onLoad` | `{ pageCount, hasTextLayer, hasOutline, isForm }` | The document opened. `hasTextLayer: false` means a scan: show "no searchable text". |
| `onFirstPageRendered` | `{ ms }` | Milliseconds from open to first painted page. |
| `onPageChange` | `{ page, pageCount }` | Zero-based page. |
| `onScaleChange` | `{ scale }` | Zoom changed. |
| `onPasswordRequired` | none | Fires before any page is shown. Call `unlock(password)`. |
| `onSearchResult` | `{ count, index, done }` | Streams as matches are found; `done` is `true` exactly once. |
| `onSelectionChange` | `{ hasSelection }` | Text selection started or cleared. |
| `onLinkPress` | `{ url?, page? }` | A link was tapped. The module never opens a URL itself. |
| `onError` | `{ code, message }` | `code` is one of the values below. |

## Methods (on the ref)

| Method | Purpose |
|---|---|
| `goToPage(page, animated?)` | Scroll until the top of the page sits at the top inset. Reports `onPageChange` once, for that page. Never animates when the user has turned animations off (Reduce Motion on iOS). |
| `unlock(password)` | Answer `onPasswordRequired`. A wrong password raises `WRONG_PASSWORD` and you can try again. |
| `search(query, { caseSensitive? })` | Start a search. Results arrive through `onSearchResult`. |
| `nextMatch()`, `previousMatch()`, `clearSearch()` | Move between matches or clear them. |
| `getSelectedText()` | `Promise<string \| null>` |
| `getOutline()` | `Promise<OutlineItem[]>`: nested `{ title, page, children }`. Empty when the PDF has none. |

## Functions (no mounted view needed)

| Function | Returns |
|---|---|
| `getDocumentInfo(uri, password?)` | `{ pageCount, pageSizes, hasTextLayer }` |
| `getThumbnail(uri, page, width, password?)` | `{ uri, width, height }`: a JPEG in the module's cache folder. |

## Error codes

`FILE_NOT_FOUND`, `NOT_A_PDF`, `CORRUPT`, `PASSWORD_REQUIRED`, `WRONG_PASSWORD`, `UNSUPPORTED_FORMAT`, `UNSUPPORTED_FEATURE`, `OUT_OF_MEMORY`, `ENGINE_UNAVAILABLE`, `CANCELLED`, `INTERNAL`. They are a closed set: map them to your own messages.

The full design of this API, including event ordering rules, is in [`sdd.md`](sdd.md).
