import ExpoModulesCore
import UIKit

final class DocumentView: ExpoView, PdfEngineListener {
  let onLoad = EventDispatcher()
  let onFirstPageRendered = EventDispatcher()
  let onPageChange = EventDispatcher()
  let onScaleChange = EventDispatcher()
  let onPasswordRequired = EventDispatcher()
  let onSearchResult = EventDispatcher()
  let onSelectionChange = EventDispatcher()
  let onLinkPress = EventDispatcher()
  let onScrollIntent = EventDispatcher()
  let onTap = EventDispatcher()
  let onError = EventDispatcher()

  private var engine: PdfKitEngine?
  private var currentSourceUri: String?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    let eng = PdfKitEngine(listener: self)
    self.engine = eng
    eng.containerView.translatesAutoresizingMaskIntoConstraints = false
    addSubview(eng.containerView)
    NSLayoutConstraint.activate([
      eng.containerView.topAnchor.constraint(equalTo: topAnchor),
      eng.containerView.bottomAnchor.constraint(equalTo: bottomAnchor),
      eng.containerView.leadingAnchor.constraint(equalTo: leadingAnchor),
      eng.containerView.trailingAnchor.constraint(equalTo: trailingAnchor)
    ])
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    engine?.handleLayoutChange()
  }

  /// Leaving the window is not the end: a modal or navigator can take the view out and put it back.
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { engine?.pause() } else { engine?.resume() }
  }

  deinit {
    engine?.destroy()
  }

  // MARK: - Props

  func setSourceUri(_ uri: String?) {
    guard let uri = uri, uri != currentSourceUri else { return }
    currentSourceUri = uri
    engine?.open(uri: uri)
  }

  func setInitialPage(_ page: Int?) {
    engine?.setInitialPage(page ?? 0)
  }

  func setContentInsets(_ insets: [String: Double]?) {
    if let insets = insets {
      engine?.setContentInsets(
        EdgeInsetsValue(
          top: insets["top"] ?? 0,
          bottom: insets["bottom"] ?? 0,
          left: insets["left"] ?? 0,
          right: insets["right"] ?? 0
        )
      )
    } else {
      engine?.setContentInsets(.zero)
    }
  }

  func setMinScale(_ scale: Double?) {
    engine?.setMinScale(scale)
  }

  func setMaxScale(_ scale: Double?) {
    engine?.setMaxScale(scale)
  }

  func setScrollIntentThresholds(_ thresholds: [String: Double]?) {
    engine?.setScrollIntentThresholds(down: thresholds?["down"], up: thresholds?["up"])
  }

  func setViewerAccessibilityLabel(_ label: String?) {
    self.accessibilityLabel = label
    engine?.setAccessibility(label: label, hint: self.accessibilityHint)
  }

  func setViewerAccessibilityHint(_ hint: String?) {
    self.accessibilityHint = hint
    engine?.setAccessibility(label: self.accessibilityLabel, hint: hint)
  }

  // MARK: - Commands

  func goToPage(_ page: Int, animated: Bool) {
    engine?.goToPage(page, animated: animated)
  }

  func unlock(_ password: String) {
    engine?.unlock(password: password)
  }

  func search(_ query: String, caseSensitive: Bool) {
    engine?.search(query: query, caseSensitive: caseSensitive)
  }

  func nextMatch() {
    engine?.nextMatch()
  }

  func previousMatch() {
    engine?.previousMatch()
  }

  func clearSearch() {
    engine?.clearSearch()
  }

  func getSelectedText() -> String? {
    return engine?.getSelectedText()
  }

  func getOutline() -> [[String: Any]] {
    return engine?.getOutline().map { $0.toDictionary() } ?? []
  }

  // MARK: - PdfEngineListener

  func engineDidLoad(openId: Int, metadata: LoadMetadata) {
    onLoad([
      "openId": openId,
      "pageCount": metadata.pageCount,
      "hasTextLayer": metadata.hasTextLayer,
      "hasOutline": metadata.hasOutline,
      "isForm": metadata.isForm
    ])
  }

  func engineDidRenderFirstPage(openId: Int, ms: Double) {
    onFirstPageRendered([
      "openId": openId,
      "ms": ms
    ])
  }

  func engineDidChangePage(openId: Int, page: Int, pageCount: Int) {
    onPageChange([
      "openId": openId,
      "page": page,
      "pageCount": pageCount
    ])
  }

  func engineDidChangeScale(openId: Int, scale: Double) {
    onScaleChange([
      "openId": openId,
      "scale": scale
    ])
  }

  func engineDidRequirePassword(openId: Int) {
    onPasswordRequired([
      "openId": openId
    ])
  }

  func engineDidEmitSearchResult(openId: Int, update: SearchUpdate) {
    onSearchResult([
      "openId": openId,
      "count": update.count,
      "index": update.index,
      "done": update.done
    ])
  }

  func engineDidChangeSelection(openId: Int, hasSelection: Bool) {
    onSelectionChange([
      "openId": openId,
      "hasSelection": hasSelection
    ])
  }

  func engineDidPressLink(openId: Int, action: LinkAction) {
    var payload: [String: Any] = ["openId": openId]
    if let url = action.url {
      payload["url"] = url
    }
    if let page = action.page {
      payload["page"] = page
    }
    onLinkPress(payload)
  }

  func engineDidScroll(openId: Int, intent: ScrollIntent) {
    onScrollIntent([
      "openId": openId,
      "direction": intent.direction.rawValue,
      "atTop": intent.atTop,
      "atEnd": intent.atEnd
    ])
  }

  func engineDidTap(openId: Int, x: Double, y: Double) {
    onTap([
      "openId": openId,
      "x": x,
      "y": y
    ])
  }

  func engineDidError(openId: Int, error: EngineError) {
    onError([
      "openId": openId,
      "code": error.code.rawValue,
      "message": error.message
    ])
  }
}
