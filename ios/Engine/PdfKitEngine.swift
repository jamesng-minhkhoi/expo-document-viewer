import Foundation
import PDFKit
import QuartzCore
import UIKit
import os.signpost

// Pure Swift/PDFKit engine adapter (SDD section 3 & 6).
// Imports NO Expo or React Native types.

public protocol PdfEngineListener: AnyObject {
  func engineDidLoad(openId: Int, metadata: LoadMetadata)
  func engineDidRenderFirstPage(openId: Int, ms: Double)
  func engineDidChangePage(openId: Int, page: Int, pageCount: Int)
  func engineDidChangeScale(openId: Int, scale: Double)
  func engineDidRequirePassword(openId: Int)
  func engineDidEmitSearchResult(openId: Int, update: SearchUpdate)
  func engineDidChangeSelection(openId: Int, hasSelection: Bool)
  func engineDidPressLink(openId: Int, action: LinkAction)
  func engineDidScroll(openId: Int, intent: ScrollIntent)
  func engineDidTap(openId: Int, x: Double, y: Double)
  func engineDidError(openId: Int, error: EngineError)
}

public final class PdfKitEngine: NSObject, PDFViewDelegate, PDFDocumentDelegate, UIGestureRecognizerDelegate {
  public let containerView: UIView
  private let pdfView: PDFView
  private weak var listener: PdfEngineListener?

  private let signpostLog = OSLog(subsystem: "expo.documentviewer", category: "PdfKitEngine")
  private var openSignpostId: OSSignpostID?
  private var searchSignpostId: OSSignpostID?

  private var openId: Int = 0
  private var activeQueue: DispatchQueue?
  private var document: PDFDocument?
  private var lockedDocument: PDFDocument?
  private var isDestroyed = false

  private var openStartTime: CFTimeInterval = 0
  private var isAttachingDocument = false
  private var waitingForFirstPage = false
  private var displayLink: CADisplayLink?
  private var initialPage: Int = 0
  private var contentInsets: EdgeInsetsValue = .zero
  private var minScale: CGFloat?
  private var maxScale: CGFloat?
  private var lastReportedPage: Int = -1
  private var lastBoundsSize: CGSize = .zero
  private var savedPageIndex: Int = 0
  private var savedScaleFactor: CGFloat?

  // Search state
  private var searchGeneration: Int = 0
  private var searchMatches: [PDFSelection] = []
  private var searchIndex: Int = -1
  private var searchActive = false
  private var lastSearchEmitTime: CFTimeInterval = 0
  private var pendingSearchFlush = false

  // Programmatic scrolling
  private var scrollLink: CADisplayLink?
  private var scrollStartTime: CFTimeInterval = 0
  private var scrollFrom: CGPoint = .zero
  private var scrollTo: CGPoint = .zero
  private var scrollCompletion: (() -> Void)?
  private static let scrollDuration: CFTimeInterval = 0.35

  private static let matchColor = UIColor(red: 1.0, green: 0.94, blue: 0.55, alpha: 1.0)
  private static let currentMatchColor = UIColor(red: 1.0, green: 0.72, blue: 0.3, alpha: 1.0)

  private var tapGesture: UITapGestureRecognizer?
  private var pendingTapLink: LinkAction?

  // Scroll intent and page taps, for hosts that hide their own bars
  private var scrollIntent = ScrollIntentTracker()
  private var scrollObservation: NSKeyValueObservation?
  private var zoomObservations: [NSKeyValueObservation] = []
  private var lastReportedScale: CGFloat = 0
  private var lastUserScrollTime: CFTimeInterval = 0
  private var pageTap: UITapGestureRecognizer?
  /// Gestures that rule out a page tap: a double tap (zoom) and a long press (selection).
  private var pageTapRivals: [UIGestureRecognizer] = []
  private var pageTapBlocked = false
  /// A touch this soon after scroll movement is stopping the scroll, not tapping the page.
  private static let scrollStopWindow: CFTimeInterval = 0.08

  private var lastLinkAction: LinkAction?
  private var lastLinkActionTime: CFTimeInterval = 0

  public init(listener: PdfEngineListener) {
    self.listener = listener
    self.containerView = UIView(frame: .zero)
    self.pdfView = PDFView(frame: .zero)
    super.init()

    containerView.clipsToBounds = true
    containerView.backgroundColor = .white

    pdfView.translatesAutoresizingMaskIntoConstraints = false
    pdfView.displayMode = .singlePageContinuous
    pdfView.displayDirection = .vertical
    pdfView.autoScales = true
    pdfView.usePageViewController(false)
    pdfView.backgroundColor = .white
    pdfView.delegate = self

    containerView.addSubview(pdfView)
    NSLayoutConstraint.activate([
      pdfView.topAnchor.constraint(equalTo: containerView.topAnchor),
      pdfView.bottomAnchor.constraint(equalTo: containerView.bottomAnchor),
      pdfView.leadingAnchor.constraint(equalTo: containerView.leadingAnchor),
      pdfView.trailingAnchor.constraint(equalTo: containerView.trailingAnchor)
    ])

    let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
    tap.cancelsTouchesInView = false
    tap.delegate = self
    pdfView.addGestureRecognizer(tap)
    self.tapGesture = tap

    let doubleTap = UITapGestureRecognizer(target: self, action: #selector(ignoreRival))
    doubleTap.numberOfTapsRequired = 2
    let longPress = UILongPressGestureRecognizer(target: self, action: #selector(ignoreRival))
    longPress.minimumPressDuration = 0.4
    let singleTap = UITapGestureRecognizer(target: self, action: #selector(handlePageTap(_:)))
    pageTapRivals = [doubleTap, longPress]
    pageTapRivals.forEach { singleTap.require(toFail: $0) }
    for recognizer in pageTapRivals + [singleTap] {
      recognizer.cancelsTouchesInView = false
      recognizer.delegate = self
      pdfView.addGestureRecognizer(recognizer)
    }
    self.pageTap = singleTap

    registerNotifications()
  }

  deinit {
    destroy()
  }

  // MARK: - Configuration

  public func setInitialPage(_ page: Int) {
    self.initialPage = max(0, page)
  }

  public func setMinScale(_ scale: Double?) {
    if let s = scale, s > 0 {
      minScale = CGFloat(s)
      pdfView.minScaleFactor = CGFloat(s)
    } else {
      minScale = nil
    }
  }

  public func setMaxScale(_ scale: Double?) {
    if let s = scale, s > 0 {
      maxScale = CGFloat(s)
      pdfView.maxScaleFactor = CGFloat(s)
    } else {
      maxScale = nil
    }
  }

  public func setContentInsets(_ insets: EdgeInsetsValue) {
    let topDelta = CGFloat(insets.top - contentInsets.top)
    self.contentInsets = insets
    applyContentInsets()
    // Keep the same content under the header when the host changes its inset on an open document.
    if topDelta != 0, document != nil, !waitingForFirstPage, let sv = findInternalScrollView(in: pdfView) {
      sv.contentOffset = clampedOffset(CGPoint(x: sv.contentOffset.x, y: sv.contentOffset.y - topDelta), in: sv)
    }
  }

  public func setScrollIntentThresholds(down: Double?, up: Double?) {
    scrollIntent.downThreshold = CGFloat(down ?? 24)
    scrollIntent.upThreshold = CGFloat(up ?? 12)
  }

  public func setAccessibility(label: String?, hint: String?) {
    containerView.accessibilityLabel = label
    containerView.accessibilityHint = hint
    pdfView.accessibilityLabel = label
    pdfView.accessibilityHint = hint
  }

  public func handleLayoutChange() {
    let newSize = containerView.bounds.size
    if lastBoundsSize != .zero && lastBoundsSize != newSize && document != nil {
      restorePageAndScaleAfterResize()
    }
    lastBoundsSize = newSize
    applyContentInsets()
    if waitingForFirstPage {
      checkFirstPageVisible()
    }
  }

  // MARK: - Open & Password

  public func open(uri: String) {
    guard !isDestroyed else { return }

    openId += 1
    let currentOpenId = openId

    cancelSearchInternal(emitClear: false)
    stopScrollAnimation()
    stopDisplayLink()
    lockedDocument = nil
    document?.delegate = nil
    document = nil
    pdfView.document = nil
    lastReportedPage = -1
    waitingForFirstPage = false

    let start = CACurrentMediaTime()
    self.openStartTime = start
    let spId = OSSignpostID(log: signpostLog)
    self.openSignpostId = spId
    os_signpost(.begin, log: signpostLog, name: "open", signpostID: spId)

    let queue = DispatchQueue(label: "expo.documentviewer.open.\(currentOpenId)", qos: .utility)
    self.activeQueue = queue

    queue.async { [weak self] in
      guard let self = self else { return }
      if self.isStale(currentOpenId) { return }

      do {
        let url = try PdfSignatureSniffer.resolveFileURL(uri)
        try PdfSignatureSniffer.validatePdfFile(at: url)
        if self.isStale(currentOpenId) { return }

        guard let doc = PDFDocument(url: url) else {
          throw EngineError(.corrupt, "PDF document could not be parsed")
        }
        if self.isStale(currentOpenId) { return }

        if doc.isLocked {
          DispatchQueue.main.async { [weak self] in
            guard let self = self, !self.isStale(currentOpenId) else { return }
            self.lockedDocument = doc
            self.endOpenSignpost()
            self.listener?.engineDidRequirePassword(openId: currentOpenId)
          }
          return
        }

        let metadata = LoadMetadata(
          pageCount: doc.pageCount,
          hasTextLayer: PdfMetadataHelper.hasTextLayer(in: doc),
          hasOutline: PdfOutlineHelper.hasOutline(in: doc),
          isForm: PdfMetadataHelper.isForm(in: doc)
        )
        if self.isStale(currentOpenId) { return }

        DispatchQueue.main.async { [weak self] in
          guard let self = self, !self.isStale(currentOpenId) else { return }
          self.attachDocument(doc, openId: currentOpenId, metadata: metadata)
        }
      } catch {
        let mapped = ErrorMapper.map(error)
        DispatchQueue.main.async { [weak self] in
          guard let self = self, !self.isStale(currentOpenId) else { return }
          self.endOpenSignpost()
          self.listener?.engineDidError(openId: currentOpenId, error: mapped)
        }
      }
    }
  }

  public func unlock(password: String) {
    guard !isDestroyed else { return }
    let currentOpenId = openId
    guard let doc = lockedDocument else { return }

    // Never log or retain password outside this block (spec A3.3).
    let pw = password
    let queue = activeQueue ?? DispatchQueue(label: "expo.documentviewer.unlock.\(currentOpenId)", qos: .utility)
    queue.async { [weak self] in
      guard let self = self, !self.isStale(currentOpenId) else { return }
      let ok = doc.unlock(withPassword: pw)
      if !ok {
        DispatchQueue.main.async { [weak self] in
          guard let self = self, !self.isStale(currentOpenId) else { return }
          self.listener?.engineDidError(
            openId: currentOpenId,
            error: EngineError(.wrongPassword, "Incorrect document password")
          )
        }
        return
      }
      let metadata = LoadMetadata(
        pageCount: doc.pageCount,
        hasTextLayer: PdfMetadataHelper.hasTextLayer(in: doc),
        hasOutline: PdfOutlineHelper.hasOutline(in: doc),
        isForm: PdfMetadataHelper.isForm(in: doc)
      )
      DispatchQueue.main.async { [weak self] in
        guard let self = self, !self.isStale(currentOpenId) else { return }
        self.lockedDocument = nil
        self.openStartTime = CACurrentMediaTime()
        self.attachDocument(doc, openId: currentOpenId, metadata: metadata)
      }
    }
  }

  private func attachDocument(_ doc: PDFDocument, openId currentOpenId: Int, metadata: LoadMetadata) {
    guard !isStale(currentOpenId) else { return }
    isAttachingDocument = true
    waitingForFirstPage = true
    self.document = doc
    doc.delegate = self
    pdfView.document = doc

    if let minS = minScale {
      pdfView.minScaleFactor = minS
    } else {
      pdfView.minScaleFactor = pdfView.scaleFactorForSizeToFit * 0.5
    }
    if let maxS = maxScale {
      pdfView.maxScaleFactor = maxS
    } else {
      pdfView.maxScaleFactor = max(4.0, pdfView.scaleFactorForSizeToFit * 4.0)
    }

    applyContentInsets()
    pdfView.autoScales = true

    scrollToInitialPage()
    observeScrolling()

    isAttachingDocument = false

    // SDD section 8.2 rule 2: onLoad -> onFirstPageRendered -> onPageChange(0)
    listener?.engineDidLoad(openId: currentOpenId, metadata: metadata)
    endOpenSignpost()

    // Off screen there is no page to see yet; `resume` starts it.
    if containerView.window != nil { startDisplayLink() }
    pdfView.layoutIfNeeded()
  }

  // MARK: - Navigation

  public func goToPage(_ pageIndex: Int, animated: Bool) {
    guard !isDestroyed, let doc = document else { return }
    guard pageIndex >= 0, pageIndex < doc.pageCount, let page = doc.page(at: pageIndex) else { return }
    let currentOpenId = openId
    scroll(to: page, rect: nil, animated: animated)
    // Report the destination once, up front; pages passed on the way are not reported.
    if lastReportedPage != pageIndex {
      lastReportedPage = pageIndex
      savedPageIndex = pageIndex
      listener?.engineDidChangePage(openId: currentOpenId, page: pageIndex, pageCount: doc.pageCount)
    }
  }

  public func getOutline() -> [OutlineNode] {
    guard let doc = document else { return [] }
    return PdfOutlineHelper.extractOutline(from: doc)
  }

  public func getSelectedText() -> String? {
    return pdfView.currentSelection?.string
  }

  // MARK: - Search

  public func search(query: String, caseSensitive: Bool) {
    guard !isDestroyed, let doc = document else { return }
    let currentOpenId = openId
    cancelSearchInternal(emitClear: false)

    let trimmed = query
    if trimmed.isEmpty {
      listener?.engineDidEmitSearchResult(openId: currentOpenId, update: SearchUpdate(count: 0, index: -1, done: true))
      return
    }

    searchGeneration += 1
    let gen = searchGeneration
    searchActive = true
    searchMatches = []
    searchIndex = -1
    lastSearchEmitTime = 0

    let spId = OSSignpostID(log: signpostLog)
    searchSignpostId = spId
    os_signpost(.begin, log: signpostLog, name: "search", signpostID: spId)

    var options: NSString.CompareOptions = []
    if !caseSensitive {
      options.insert(.caseInsensitive)
    }

    // Begin async PDFKit find; delegate callbacks deliver matches progressively.
    doc.delegate = self
    doc.beginFindString(trimmed, withOptions: options)

    // Guard in case delegate finishes synchronously or matches are found quickly.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.0) { [weak self] in
      guard let self = self, self.searchGeneration == gen, !self.isStale(currentOpenId) else { return }
      // No-op; keep reference active.
    }
  }

  public func nextMatch() {
    guard !isDestroyed, searchActive, !searchMatches.isEmpty else { return }
    searchIndex = (searchIndex + 1) % searchMatches.count
    focusCurrentMatch()
  }

  public func previousMatch() {
    guard !isDestroyed, searchActive, !searchMatches.isEmpty else { return }
    searchIndex = (searchIndex - 1 + searchMatches.count) % searchMatches.count
    focusCurrentMatch()
  }

  public func clearSearch() {
    cancelSearchInternal(emitClear: true)
  }

  private func cancelSearchInternal(emitClear: Bool) {
    searchGeneration += 1
    searchActive = false
    pendingSearchFlush = false
    document?.cancelFindString()
    searchMatches = []
    searchIndex = -1
    pdfView.highlightedSelections = nil
    if let sp = searchSignpostId {
      os_signpost(.end, log: signpostLog, name: "search", signpostID: sp)
      searchSignpostId = nil
    }
    _ = emitClear
  }

  private func focusCurrentMatch() {
    guard searchIndex >= 0, searchIndex < searchMatches.count else { return }
    applySearchHighlights()
    scroll(to: searchMatches[searchIndex], animated: true)
    listener?.engineDidEmitSearchResult(
      openId: openId,
      update: SearchUpdate(count: searchMatches.count, index: searchIndex, done: true)
    )
  }

  private func applySearchHighlights() {
    // PDFView doesn't redraw a page it has already drawn when only the color of a selection changes,
    // so clear the highlights and hand it new selections.
    pdfView.highlightedSelections = nil
    pdfView.highlightedSelections = searchMatches.enumerated().map { i, match in
      let highlight = (match.copy() as? PDFSelection) ?? match
      highlight.color = i == searchIndex ? Self.currentMatchColor : Self.matchColor
      return highlight
    }
  }

  private func scroll(to selection: PDFSelection, animated: Bool) {
    guard let page = selection.pages.first else { return }
    scroll(to: page, rect: selection.bounds(for: page), animated: animated) { [weak self] in
      self?.handlePageChanged()
    }
  }

  // MARK: - Programmatic scrolling
  //
  // PDFView.go(to:) ignores the content insets we set on its scroll view, so it can leave the destination
  // under the host's header or off screen. These helpers compute the offset themselves.

  /// Puts the top of `page` just below the top inset, or `rect` (page space) a third of the way down the visible area.
  private func scroll(to page: PDFPage, rect: CGRect?, animated: Bool, completion: (() -> Void)? = nil) {
    guard let sv = findInternalScrollView(in: pdfView) else { return }
    stopScrollAnimation()
    sv.setContentOffset(sv.contentOffset, animated: false) // stop any deceleration
    pdfView.layoutIfNeeded()

    let target = pdfView.convert(rect ?? page.bounds(for: pdfView.displayBox), from: page)
    let inset = sv.contentInset
    let visibleHeight = max(0, sv.bounds.height - inset.top - inset.bottom)
    let gap = rect == nil ? 0 : visibleHeight / 3
    var offset = sv.contentOffset
    offset.y += target.minY - inset.top - gap
    if rect != nil && (target.minX < 0 || target.maxX > sv.bounds.width) {
      offset.x += target.midX - sv.bounds.width / 2
    }
    offset = clampedOffset(offset, in: sv)

    guard animated, !UIAccessibility.isReduceMotionEnabled, containerView.window != nil else {
      sv.contentOffset = offset
      resetScrollIntent()
      completion?()
      return
    }
    // Long jumps start nearby, so the motion shows direction without flying past every page.
    var from = sv.contentOffset
    let maxTravel = sv.bounds.height * 1.5
    if abs(offset.y - from.y) > maxTravel {
      from.y = offset.y + (offset.y > from.y ? -maxTravel : maxTravel)
      from = clampedOffset(from, in: sv)
    }
    scrollFrom = from
    scrollTo = offset
    scrollCompletion = completion
    scrollStartTime = CACurrentMediaTime()
    let link = CADisplayLink(target: self, selector: #selector(onScrollTick))
    link.add(to: .main, forMode: .common)
    scrollLink = link
  }

  @objc private func onScrollTick() {
    guard !isDestroyed, let sv = findInternalScrollView(in: pdfView), !sv.isTracking else {
      stopScrollAnimation() // the user took over
      return
    }
    let t = min(1, (CACurrentMediaTime() - scrollStartTime) / Self.scrollDuration)
    let eased = CGFloat(1 - pow(1 - t, 3))
    sv.contentOffset = CGPoint(
      x: scrollFrom.x + (scrollTo.x - scrollFrom.x) * eased,
      y: scrollFrom.y + (scrollTo.y - scrollFrom.y) * eased
    )
    if t >= 1 {
      let done = scrollCompletion
      stopScrollAnimation()
      done?()
    }
  }

  private func stopScrollAnimation() {
    scrollLink?.invalidate()
    scrollLink = nil
    scrollCompletion = nil
  }

  // MARK: - Scroll intent

  /// PDFView owns its scroll view's delegate, so watch the offset instead of replacing it.
  private func observeScrolling() {
    guard let sv = findInternalScrollView(in: pdfView) else { return }
    scrollObservation = sv.observe(\.contentOffset) { [weak self] sv, _ in
      self?.handleScroll(sv)
    }
    // PDFView posts no scale notification for its own double-tap zoom, so watch for that too.
    lastReportedScale = pdfView.scaleFactor
    zoomObservations = [
      sv.observe(\.zoomScale) { [weak self] _, _ in self?.checkScaleSoon() },
      sv.observe(\.contentSize) { [weak self] _, _ in self?.checkScaleSoon() }
    ]
    resetScrollIntent()
  }

  private func scrollPosition(_ sv: UIScrollView) -> (offset: CGFloat, atTop: Bool, atEnd: Bool) {
    let maxOffset = max(0, sv.contentSize.height + sv.contentInset.top + sv.contentInset.bottom - sv.bounds.height)
    let offset = min(max(0, sv.contentOffset.y + sv.contentInset.top), maxOffset)
    return (offset, offset <= 1, offset >= maxOffset - 1)
  }

  private func resetScrollIntent() {
    guard let sv = findInternalScrollView(in: pdfView) else { return }
    let p = scrollPosition(sv)
    scrollIntent.reset(offset: p.offset, atTop: p.atTop, atEnd: p.atEnd)
  }

  private func handleScroll(_ sv: UIScrollView) {
    guard !isDestroyed else { return }
    let p = scrollPosition(sv)
    if scrollLink != nil || isAttachingDocument || waitingForFirstPage {
      scrollIntent.reset(offset: p.offset, atTop: p.atTop, atEnd: p.atEnd)
      return
    }
    let byUser = (sv.isTracking || sv.isDragging || sv.isDecelerating) && !sv.isZooming && !sv.isZoomBouncing
    guard byUser else {
      scrollIntent.rebase(offset: p.offset, atTop: p.atTop, atEnd: p.atEnd)
      return
    }
    lastUserScrollTime = CACurrentMediaTime()
    if let intent = scrollIntent.onUserScroll(offset: p.offset, atTop: p.atTop, atEnd: p.atEnd) {
      listener?.engineDidScroll(openId: openId, intent: intent)
    }
  }

  private func clampedOffset(_ offset: CGPoint, in sv: UIScrollView) -> CGPoint {
    let inset = sv.contentInset
    let maxX = max(-inset.left, sv.contentSize.width + inset.right - sv.bounds.width)
    let maxY = max(-inset.top, sv.contentSize.height + inset.bottom - sv.bounds.height)
    return CGPoint(
      x: min(max(offset.x, -inset.left), maxX),
      y: min(max(offset.y, -inset.top), maxY)
    )
  }

  private func scrollToInitialPage() {
    guard let doc = document, let page = doc.page(at: min(initialPage, max(0, doc.pageCount - 1))) else { return }
    scroll(to: page, rect: nil, animated: false)
  }

  // MARK: - PDFDocumentDelegate

  public func didMatchString(_ instance: PDFSelection) {
    guard !isDestroyed, searchActive else { return }
    let currentOpenId = openId
    let gen = searchGeneration
    DispatchQueue.main.async { [weak self] in
      guard let self = self, !self.isStale(currentOpenId), self.searchActive, self.searchGeneration == gen else {
        return
      }
      self.searchMatches.append(instance)
      let isFirst = self.searchIndex == -1
      if isFirst {
        self.searchIndex = 0
      }
      self.applySearchHighlights()
      if isFirst {
        self.scroll(to: instance, animated: false)
      }
      let now = CACurrentMediaTime()
      if now - self.lastSearchEmitTime >= 0.1 {
        self.lastSearchEmitTime = now
        self.listener?.engineDidEmitSearchResult(
          openId: currentOpenId,
          update: SearchUpdate(count: self.searchMatches.count, index: self.searchIndex, done: false)
        )
      } else if !self.pendingSearchFlush {
        self.pendingSearchFlush = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
          guard let self = self, !self.isStale(currentOpenId), self.searchActive, self.searchGeneration == gen else {
            return
          }
          self.pendingSearchFlush = false
          self.lastSearchEmitTime = CACurrentMediaTime()
          self.listener?.engineDidEmitSearchResult(
            openId: currentOpenId,
            update: SearchUpdate(count: self.searchMatches.count, index: self.searchIndex, done: false)
          )
        }
      }
    }
  }

  public func documentDidEndDocumentFind(_ notification: Notification) {
    guard !isDestroyed, searchActive else { return }
    let currentOpenId = openId
    let gen = searchGeneration
    DispatchQueue.main.async { [weak self] in
      guard let self = self, !self.isStale(currentOpenId), self.searchActive, self.searchGeneration == gen else {
        return
      }
      if let sp = self.searchSignpostId {
        os_signpost(.end, log: self.signpostLog, name: "search", signpostID: sp)
        self.searchSignpostId = nil
      }
      self.pendingSearchFlush = false
      let count = self.searchMatches.count
      let idx = count > 0 ? max(0, self.searchIndex) : -1
      self.listener?.engineDidEmitSearchResult(
        openId: currentOpenId,
        update: SearchUpdate(count: count, index: idx, done: true)
      )
    }
  }

  // MARK: - PDFViewDelegate & Links

  private func emitLinkOnce(_ action: LinkAction) {
    let now = CACurrentMediaTime()
    if lastLinkAction == action && now - lastLinkActionTime < 0.75 {
      return
    }
    lastLinkAction = action
    lastLinkActionTime = now
    listener?.engineDidPressLink(openId: openId, action: action)
  }

  public func pdfViewWillClick(onLink sender: PDFView, with url: URL) {
    // Never open external URLs automatically (spec A4.4).
    guard !isDestroyed else { return }
    emitLinkOnce(LinkAction(url: url.absoluteString, page: nil))
  }

  public func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldReceive touch: UITouch
  ) -> Bool {
    if gestureRecognizer === pageTap, !isDestroyed {
      // Decide at touch-down, before PDFView follows a link, clears a selection or stops a scroll.
      pageTapBlocked = isLink(at: touch.location(in: pdfView))
        || !(pdfView.currentSelection?.string ?? "").isEmpty
        || CACurrentMediaTime() - lastUserScrollTime < Self.scrollStopWindow
      return true
    }
    guard gestureRecognizer === tapGesture, !isDestroyed, let doc = document else {
      return true
    }
    let pointInPdfView = touch.location(in: pdfView)
    pendingTapLink = resolveLinkAction(at: pointInPdfView, in: doc)
    return true
  }

  public func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    return true
  }

  private func resolveLinkAction(at pointInPdfView: CGPoint, in doc: PDFDocument) -> LinkAction? {
    guard let page = pdfView.page(for: pointInPdfView, nearest: false) else { return nil }
    let pagePoint = pdfView.convert(pointInPdfView, to: page)
    guard let annotation = page.annotation(at: pagePoint),
          let annotType = annotation.type,
          annotType == "Link" || annotType == PDFAnnotationSubtype.link.rawValue else {
      return nil
    }
    if let destPage = annotation.destination?.page {
      let idx = doc.index(for: destPage)
      if idx != NSNotFound {
        return LinkAction(url: nil, page: idx)
      }
    } else if let action = annotation.action as? PDFActionGoTo, let destPage = action.destination.page {
      let idx = doc.index(for: destPage)
      if idx != NSNotFound {
        return LinkAction(url: nil, page: idx)
      }
    }
    // External URL links are reported via pdfViewWillClick(onLink:with:).
    return nil
  }

  private func isLink(at pointInPdfView: CGPoint) -> Bool {
    guard let page = pdfView.page(for: pointInPdfView, nearest: false),
          let annotation = page.annotation(at: pdfView.convert(pointInPdfView, to: page)) else { return false }
    return annotation.type == "Link" || annotation.type == PDFAnnotationSubtype.link.rawValue
  }

  @objc private func ignoreRival() {} // PDFView handles these itself; they only tell pageTap to stand down.

  @objc private func handlePageTap(_ gesture: UITapGestureRecognizer) {
    guard !isDestroyed, gesture.state == .ended, document != nil, !waitingForFirstPage, !pageTapBlocked else { return }
    let point = gesture.location(in: containerView)
    listener?.engineDidTap(openId: openId, x: Double(point.x), y: Double(point.y))
  }

  @objc private func handleTap(_ gesture: UITapGestureRecognizer) {
    guard !isDestroyed, gesture.state == .ended, let doc = document else { return }
    let action = pendingTapLink ?? resolveLinkAction(at: gesture.location(in: pdfView), in: doc)
    pendingTapLink = nil
    if let action = action {
      emitLinkOnce(action)
    }
  }

  // MARK: - Notifications & First-Page Display Link

  private func registerNotifications() {
    let nc = NotificationCenter.default
    nc.addObserver(self, selector: #selector(handlePageChanged), name: .PDFViewPageChanged, object: pdfView)
    nc.addObserver(self, selector: #selector(handleVisiblePagesChanged), name: .PDFViewVisiblePagesChanged, object: pdfView)
    nc.addObserver(self, selector: #selector(handleScaleChanged), name: .PDFViewScaleChanged, object: pdfView)
    nc.addObserver(self, selector: #selector(handleSelectionChanged), name: .PDFViewSelectionChanged, object: pdfView)
    nc.addObserver(self, selector: #selector(handleMemoryWarning), name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
  }

  @objc private func handlePageChanged() {
    guard scrollLink == nil, !isDestroyed, !isAttachingDocument, !waitingForFirstPage, let doc = document else { return }
    let idx = currentPageIndex()
    if idx != lastReportedPage {
      lastReportedPage = idx
      savedPageIndex = idx
      listener?.engineDidChangePage(openId: openId, page: idx, pageCount: doc.pageCount)
    }
  }

  @objc private func handleVisiblePagesChanged() {
    if waitingForFirstPage && !isAttachingDocument {
      checkFirstPageVisible()
    }
  }

  /// The scale is read on the next turn of the run loop, once PDFView has updated its own value.
  private func checkScaleSoon() {
    DispatchQueue.main.async { [weak self] in self?.handleScaleChanged() }
  }

  @objc private func handleScaleChanged() {
    guard !isDestroyed, !isAttachingDocument, !waitingForFirstPage, document != nil else { return }
    guard abs(pdfView.scaleFactor - lastReportedScale) > 0.0001 else { return }
    lastReportedScale = pdfView.scaleFactor
    // At the page fit there is nothing to restore after a resize: the new size has its own fit.
    let atFit = abs(pdfView.scaleFactor - pdfView.scaleFactorForSizeToFit) < 0.001
    savedScaleFactor = atFit ? nil : pdfView.scaleFactor
    listener?.engineDidChangeScale(openId: openId, scale: Double(pdfView.scaleFactor))
  }

  @objc private func handleSelectionChanged() {
    guard !isDestroyed, document != nil else { return }
    let has = !(pdfView.currentSelection?.string ?? "").isEmpty
    listener?.engineDidChangeSelection(openId: openId, hasSelection: has)
  }

  @objc private func handleMemoryWarning() {
    // Release transient search highlights? Keep active matches small; caches live in PdfThumbnailService.
  }

  private func startDisplayLink() {
    stopDisplayLink()
    let link = CADisplayLink(target: self, selector: #selector(onDisplayLinkTick))
    link.add(to: .main, forMode: .common)
    self.displayLink = link
  }

  private func stopDisplayLink() {
    displayLink?.invalidate()
    displayLink = nil
  }

  @objc private func onDisplayLinkTick() {
    checkFirstPageVisible()
  }

  private func checkFirstPageVisible() {
    guard waitingForFirstPage, !isDestroyed, let doc = document else { return }
    let visible = pdfView.visiblePages
    let targetIdx = min(initialPage, max(0, doc.pageCount - 1))
    let hasTarget = visible.contains { doc.index(for: $0) == targetIdx }
    if hasTarget || !visible.isEmpty {
      // Page sizes and scale settle during layout, so place the first page again before reporting it.
      scrollToInitialPage()
      waitingForFirstPage = false
      stopDisplayLink()

      let elapsedMs = max(0.1, ((CACurrentMediaTime() - openStartTime) * 1000.0 * 100.0).rounded() / 100.0)
      let spId = OSSignpostID(log: signpostLog)
      os_signpost(.event, log: signpostLog, name: "firstPage", signpostID: spId)
      let currentOpenId = openId
      listener?.engineDidRenderFirstPage(openId: currentOpenId, ms: elapsedMs)

      let pageIdx = currentPageIndex()
      lastReportedPage = pageIdx
      savedPageIndex = pageIdx
      listener?.engineDidChangePage(openId: currentOpenId, page: pageIdx, pageCount: doc.pageCount)
    }
  }

  private func currentPageIndex() -> Int {
    guard let doc = document, let page = pdfView.currentPage else { return 0 }
    let idx = doc.index(for: page)
    return idx == NSNotFound ? 0 : idx
  }

  private func applyContentInsets() {
    let insets = UIEdgeInsets(
      top: CGFloat(contentInsets.top),
      left: CGFloat(contentInsets.left),
      bottom: CGFloat(contentInsets.bottom),
      right: CGFloat(contentInsets.right)
    )
    if let scrollView = findInternalScrollView(in: pdfView) {
      // The host owns the insets; don't let UIKit add the safe area on top of them.
      scrollView.contentInsetAdjustmentBehavior = .never
      guard scrollView.contentInset != insets else { return }
      scrollView.contentInset = insets
      scrollView.scrollIndicatorInsets = insets
    }
  }

  private func findInternalScrollView(in view: UIView) -> UIScrollView? {
    if let sv = view as? UIScrollView {
      return sv
    }
    for sub in view.subviews {
      if let found = findInternalScrollView(in: sub) {
        return found
      }
    }
    return nil
  }

  private func restorePageAndScaleAfterResize() {
    guard let doc = document else { return }
    let idx = min(savedPageIndex, max(0, doc.pageCount - 1))
    if let scale = savedScaleFactor {
      pdfView.scaleFactor = scale
    }
    if let page = doc.page(at: idx) {
      scroll(to: page, rect: nil, animated: false)
    }
  }

  private func endOpenSignpost() {
    if let sp = openSignpostId {
      os_signpost(.end, log: signpostLog, name: "open", signpostID: sp)
      openSignpostId = nil
    }
  }

  private func isStale(_ id: Int) -> Bool {
    return isDestroyed || id != openId
  }

  // MARK: - Teardown (A9.5)

  /// Off screen: stop everything that ticks. The display link also holds the engine, so it must not outlive the window.
  public func pause() {
    stopScrollAnimation()
    stopDisplayLink()
  }

  public func resume() {
    if waitingForFirstPage && !isDestroyed { startDisplayLink() }
  }

  public func destroy() {
    guard !isDestroyed else { return }
    isDestroyed = true
    openId += 1
    cancelSearchInternal(emitClear: false)
    stopScrollAnimation()
    stopDisplayLink()
    endOpenSignpost()
    NotificationCenter.default.removeObserver(self)
    lockedDocument = nil
    document?.delegate = nil
    document = nil
    pdfView.delegate = nil
    pdfView.document = nil
    scrollObservation = nil
    zoomObservations = []
    for recognizer in [tapGesture, pageTap].compactMap({ $0 }) + pageTapRivals {
      pdfView.removeGestureRecognizer(recognizer)
    }
    tapGesture = nil
    pageTap = nil
    pageTapRivals = []
  }
}
