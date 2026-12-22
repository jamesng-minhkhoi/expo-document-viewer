package expo.modules.documentviewer

import android.content.Context
import expo.modules.documentviewer.engine.AndroidPdfEngine
import expo.modules.documentviewer.engine.EdgeInsetsValue
import expo.modules.documentviewer.engine.EngineError
import expo.modules.documentviewer.engine.LinkAction
import expo.modules.documentviewer.engine.LoadMetadata
import expo.modules.documentviewer.engine.PdfEngineListener
import expo.modules.documentviewer.engine.ScrollIntent
import expo.modules.documentviewer.engine.SearchUpdate
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class DocumentView(context: Context, appContext: AppContext) : ExpoView(context, appContext), PdfEngineListener {
  private val onLoad by EventDispatcher()
  private val onFirstPageRendered by EventDispatcher()
  private val onPageChange by EventDispatcher()
  private val onScaleChange by EventDispatcher()
  private val onPasswordRequired by EventDispatcher()
  private val onSearchResult by EventDispatcher()
  private val onSelectionChange by EventDispatcher()
  private val onLinkPress by EventDispatcher()
  private val onScrollIntent by EventDispatcher()
  private val onTap by EventDispatcher()
  private val onError by EventDispatcher()

  private var engine: AndroidPdfEngine? = null
  private var currentSourceUri: String? = null

  init {
    val eng = AndroidPdfEngine(context, this)
    engine = eng
    addView(
      eng.containerView,
      LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    )
  }

  /** Leaving the window is not the end: a modal or navigator can take the view out and put it back. */
  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    engine?.pause()
  }

  /** React has dropped the view for good. */
  fun destroy() {
    engine?.destroy()
    engine = null
  }

  // Props
  fun setSourceUri(uri: String?) {
    if (uri == null || uri == currentSourceUri) return
    currentSourceUri = uri
    engine?.open(uri)
  }

  fun setInitialPage(page: Int?) {
    engine?.setInitialPage(page ?: 0)
  }

  fun setContentInsets(insets: Map<String, Double>?) {
    if (insets != null) {
      engine?.setContentInsets(
        EdgeInsetsValue(
          top = insets["top"] ?: 0.0,
          bottom = insets["bottom"] ?: 0.0,
          left = insets["left"] ?: 0.0,
          right = insets["right"] ?: 0.0,
        )
      )
    } else {
      engine?.setContentInsets(EdgeInsetsValue.ZERO)
    }
  }

  fun setMinScale(scale: Double?) {
    engine?.setMinScale(scale)
  }

  fun setMaxScale(scale: Double?) {
    engine?.setMaxScale(scale)
  }

  fun setScrollIntentThresholds(thresholds: Map<String, Double>?) {
    engine?.setScrollIntentThresholds(thresholds?.get("down"), thresholds?.get("up"))
  }

  fun setViewerAccessibilityLabel(label: String?) {
    contentDescription = label
    engine?.setAccessibility(label, null)
  }

  fun setViewerAccessibilityHint(hint: String?) {
    engine?.setAccessibility(contentDescription?.toString(), hint)
  }

  // Commands
  fun goToPage(page: Int, animated: Boolean) {
    engine?.goToPage(page, animated)
  }

  fun unlock(password: String) {
    engine?.unlock(password)
  }

  fun search(query: String, caseSensitive: Boolean) {
    engine?.search(query, caseSensitive)
  }

  fun nextMatch() {
    engine?.nextMatch()
  }

  fun previousMatch() {
    engine?.previousMatch()
  }

  fun clearSearch() {
    engine?.clearSearch()
  }

  fun getSelectedText(): String? = engine?.getSelectedText()

  fun getOutline(): List<Map<String, Any>> = engine?.getOutline()?.map { it.toMap() } ?: emptyList()

  // PdfEngineListener
  override fun onLoad(openId: Int, metadata: LoadMetadata) {
    onLoad(
      mapOf(
        "openId" to openId,
        "pageCount" to metadata.pageCount,
        "hasTextLayer" to metadata.hasTextLayer,
        "hasOutline" to metadata.hasOutline,
        "isForm" to metadata.isForm,
      )
    )
  }

  override fun onFirstPageRendered(openId: Int, ms: Double) {
    onFirstPageRendered(mapOf("openId" to openId, "ms" to ms))
  }

  override fun onPageChange(openId: Int, page: Int, pageCount: Int) {
    onPageChange(mapOf("openId" to openId, "page" to page, "pageCount" to pageCount))
  }

  override fun onScaleChange(openId: Int, scale: Double) {
    onScaleChange(mapOf("openId" to openId, "scale" to scale))
  }

  override fun onPasswordRequired(openId: Int) {
    onPasswordRequired(mapOf("openId" to openId))
  }

  override fun onSearchResult(openId: Int, update: SearchUpdate) {
    onSearchResult(
      mapOf(
        "openId" to openId,
        "count" to update.count,
        "index" to update.index,
        "done" to update.done,
      )
    )
  }

  override fun onSelectionChange(openId: Int, hasSelection: Boolean) {
    onSelectionChange(mapOf("openId" to openId, "hasSelection" to hasSelection))
  }

  override fun onLinkPress(openId: Int, action: LinkAction) {
    val payload = HashMap<String, Any>()
    payload["openId"] = openId
    action.url?.let { payload["url"] = it }
    action.page?.let { payload["page"] = it }
    onLinkPress(payload)
  }

  override fun onScrollIntent(openId: Int, intent: ScrollIntent) {
    onScrollIntent(
      mapOf(
        "openId" to openId,
        "direction" to intent.direction.wireName,
        "atTop" to intent.atTop,
        "atEnd" to intent.atEnd,
      )
    )
  }

  override fun onTap(openId: Int, x: Double, y: Double) {
    onTap(mapOf("openId" to openId, "x" to x, "y" to y))
  }

  override fun onError(openId: Int, error: EngineError) {
    onError(
      mapOf(
        "openId" to openId,
        "code" to error.code.wireName,
        "message" to error.message,
      )
    )
  }
}
