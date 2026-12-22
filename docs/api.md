# API

The exact types are in [`src/types.ts`](../src/types.ts).

## `<DocumentView />` props

| Prop | Type | Notes |
|---|---|---|
| `source` | `{ uri: string }` | A local `file://` URI, in any of the [formats](#file-formats) below. Downloading is your job. |
| `initialPage` | `number` | Zero-based. |
| `contentInsets` | `{ top, bottom, left, right }` | Let pages scroll under or clear of your own header and bar. |
| `minScale`, `maxScale` | `number` | Zoom limits. |
| `scrollIntentThresholds` | `{ down?, up? }` | Points of travel before `onScrollIntent` reports a direction. Default `{ down: 24, up: 12 }`. |
| `accessibilityLabel`, `accessibilityHint` | `string` | Forwarded to the native view. |
| `style` | `StyleProp<ViewStyle>` | |

## Events

| Event | Payload | When |
|---|---|---|
| `onLoad` | `{ format, truncated, pageCount, hasTextLayer, hasOutline, isForm }` | The document opened. `format` is `'pdf'`, `'image'`, `'gif'`, `'text'`, `'csv'`, `'rtf'`, `'docx'` or `'xlsx'`. `truncated: true` means only the first part is shown: say so and offer the original. `hasTextLayer: false` means a scan or photo: show "no searchable text". |
| `onFirstPageRendered` | `{ ms }` | Milliseconds from open to first painted page, conversion included. |
| `onPageChange` | `{ page, pageCount }` | Zero-based page. |
| `onScaleChange` | `{ scale }` | Zoom changed. |
| `onPasswordRequired` | none | Fires before any page is shown. Call `unlock(password)`. |
| `onSearchResult` | `{ count, index, done }` | Streams as matches are found; `done` is `true` exactly once. |
| `onSelectionChange` | `{ hasSelection }` | Text selection started or cleared. |
| `onLinkPress` | `{ url?, page? }` | A link was tapped. The module never opens a URL itself. |
| `onScrollIntent` | `{ direction, atTop, atEnd }` | The reader started scrolling `'up'` or `'down'`, or reached the top or end. Once per change of direction, not per frame. |
| `onTap` | `{ x, y }` | A single tap on the page, in points from the top left of the view. |
| `onError` | `{ code, message }` | `code` is one of the values below. |

### Hide your bars on scroll

<img src="media/gestures.gif" width="260" alt="Scrolling down hides the header and page strip, scrolling up brings them back, and a tap on the page toggles them">

```tsx
const HEADER = 96;
const FOOTER = 120;

function Reader({ uri }: { uri: string }) {
  const [shown, setShown] = useState(true);
  const y = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(y, { toValue: shown ? 0 : 1, duration: 300, useNativeDriver: true }).start();
  }, [shown, y]);
  const slide = (by: number) => ({
    transform: [{ translateY: y.interpolate({ inputRange: [0, 1], outputRange: [0, by] }) }],
  });

  return (
    <View style={{ flex: 1 }}>
      <DocumentView
        style={{ flex: 1 }}
        source={{ uri }}
        contentInsets={{ top: HEADER, bottom: FOOTER, left: 0, right: 0 }}
        onScrollIntent={({ direction, atEnd }) => setShown(direction === 'up' || atEnd)}
        onTap={() => setShown((s) => !s)}
      />
      <Animated.View pointerEvents={shown ? 'auto' : 'none'} style={[styles.header, slide(-HEADER)]} />
      <Animated.View pointerEvents={shown ? 'auto' : 'none'} style={[styles.footer, slide(FOOTER)]} />
    </View>
  );
}
```

- Keep `contentInsets` the same while the bars hide, or the page will jump.
- `onScrollIntent` reports only the reader's own scrolling, including the glide after a flick. `goToPage`, search and zooming never trigger it.
- `onTap` skips taps on links, double taps, long presses, and taps that clear a selection or stop a moving page. It waits about a third of a second to rule out a double tap.
- Don't hide controls while a screen reader is on. [`demo/Reader.tsx`](../demo/Reader.tsx) shows that, plus Reduce Motion.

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
| `clearConvertedFiles()` | Deletes the PDF copies made from other formats. Call it when someone signs out. |

## File formats

The content decides the format, not the file name. The one exception is CSV, which looks like any other text, so it needs a `.csv` or `.tsv` name.

| Format | Kept | Not kept |
|---|---|---|
| JPEG, PNG, HEIC, WebP | The picture, upright. Above 12 megapixels it is scaled down | Transparency becomes white |
| GIF | Animation, zoom | No search or text |
| Plain text | UTF-8, UTF-16 and Windows-1252 | The end of a file over 2 MB (`truncated`) |
| CSV, TSV | Columns; the separator is detected | Rows after 50,000 cells (`truncated`) |
| RTF | Text styles, alignment, tables, PNG and JPEG pictures | Headers and footers, footnotes, other picture types |
| Word `.docx` | Text styles, headings, lists, tables, pictures, links, page size and breaks | Headers and footers, text boxes, charts, exact line breaks; fonts the phone lacks are replaced |
| Excel `.xlsx` | Every visible sheet, number and date formats, colors, merged cells, column widths | Charts, pictures; formulas show their last saved value |

- The first open of these files takes longer, because the phone lays the pages out. The copy is kept in the cache folder (100 MB at most, oldest deleted first), so the next open is quick.
- PowerPoint, TIFF, old `.doc` and `.xls`, and password-protected Office files report `UNSUPPORTED_FORMAT`. A damaged Word or Excel file reports `CORRUPT`.
- Files are laid out with scripts off and no network access.

## Error codes

`FILE_NOT_FOUND`, `NOT_A_PDF`, `CORRUPT`, `PASSWORD_REQUIRED`, `WRONG_PASSWORD`, `UNSUPPORTED_FORMAT`, `UNSUPPORTED_FEATURE`, `OUT_OF_MEMORY`, `ENGINE_UNAVAILABLE`, `CANCELLED`, `INTERNAL`. They are a closed set: map them to your own messages.

The full design of this API, including event ordering rules, is in [`sdd.md`](sdd.md).
