/**
 * Event trace normalization for cross-platform parity comparison (SDD section 8.2).
 * Strips volatile fields (timestamps, open timing `ms`, scale float jitter, platform strings)
 * and collapses consecutive duplicate `onScaleChange` / intermediate streaming `onSearchResult`
 * events with `done: false` so deterministic event ordering and semantic payloads are compared.
 */
export function normalizeTrace(events) {
  if (!Array.isArray(events)) {
    throw new Error('Trace events must be an array');
  }
  const out = [];
  for (const raw of events) {
    const type = raw?.type;
    if (!type) continue;

    switch (type) {
      case 'onLoad':
        out.push({
          type,
          pageCount: raw.pageCount,
          hasTextLayer: raw.hasTextLayer,
          hasOutline: raw.hasOutline,
          isForm: raw.isForm,
        });
        break;
      case 'onFirstPageRendered':
        out.push({ type, hasPositiveMs: typeof raw.ms === 'number' && raw.ms > 0 });
        break;
      case 'onPageChange': {
        const entry = { type, page: raw.page, pageCount: raw.pageCount };
        const prev = out[out.length - 1];
        // Collapse duplicate consecutive onPageChange with identical page/pageCount.
        if (prev && prev.type === type && prev.page === entry.page && prev.pageCount === entry.pageCount) {
          continue;
        }
        out.push(entry);
        break;
      }
      case 'onScaleChange': {
        const prev = out[out.length - 1];
        if (prev && prev.type === type) continue;
        out.push({ type });
        break;
      }
      case 'onPasswordRequired':
        out.push({ type });
        break;
      case 'onSearchResult': {
        const entry = { type, count: raw.count, index: raw.index, done: Boolean(raw.done) };
        const prev = out[out.length - 1];
        // Collapse intermediate streaming updates when both are done: false and count/index match
        if (
          prev &&
          prev.type === type &&
          !prev.done &&
          !entry.done &&
          prev.count === entry.count &&
          prev.index === entry.index
        ) {
          continue;
        }
        out.push(entry);
        break;
      }
      case 'onSelectionChange':
        out.push({ type, hasSelection: Boolean(raw.hasSelection) });
        break;
      case 'onLinkPress':
        out.push({
          type,
          ...(raw.url !== undefined ? { url: raw.url } : {}),
          ...(raw.page !== undefined ? { page: raw.page } : {}),
        });
        break;
      case 'onError':
        out.push({ type, code: raw.code });
        break;
      case 'action':
        out.push({ type, name: raw.name });
        break;
      default:
        out.push({ type });
        break;
    }
  }
  return out;
}

export function tracesEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
