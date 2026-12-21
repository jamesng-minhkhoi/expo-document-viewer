export function buildErrorsSummary(doc) {
  const cases = doc?.cases || {};
  return {
    corrupt: cases.corrupt?.code ?? null,
    zeroByte: cases['zero-byte']?.code ?? null,
    notAPdf: cases['not-a-pdf']?.code ?? null,
    missing: cases.missing?.code ?? null,
  };
}

export function buildSearchSummary(doc) {
  const knownDone = (doc?.knownTermEvents || []).filter((e) => e.type === 'onSearchResult' && e.done === true);
  const absentDone = (doc?.absentTermEvents || []).filter((e) => e.type === 'onSearchResult' && e.done === true);
  return {
    knownCount: knownDone[0]?.count ?? null,
    absentCount: absentDone[0]?.count ?? null,
    nextMatchFrom: doc?.indexBeforeNext ?? null,
    nextMatchTo: doc?.indexAfterNext ?? null,
    afterClear: doc?.eventsAfterClear ?? null,
  };
}

export function buildNavSummary(doc) {
  const events = doc?.events || [];
  const gotoEvt = events.find((e) => e.type === 'onPageChange' && e.page === 2);
  const outline = Array.isArray(doc?.outline) ? doc.outline : [];
  const compOutline = Array.isArray(doc?.compressedOutline) ? doc.compressedOutline : [];
  return {
    goToPageResult: gotoEvt ? gotoEvt.page : null,
    outlineRoots: outline.length,
    outlineFirstTitle: outline[0]?.title ?? null,
    compressedOutlineRoots: doc?.compressedOutlineRoots ?? compOutline.length,
    compressedOutlineFirstTitle: doc?.compressedOutlineFirstTitle ?? compOutline[0]?.title ?? null,
    thumbnailWidth: doc?.thumbnail?.width ?? null,
    thumbnailHeight: doc?.thumbnail?.height ?? null,
  };
}
