package expo.modules.documentviewer

import expo.modules.documentviewer.engine.ErrorMapper
import expo.modules.documentviewer.engine.PdfMetadataHelper
import expo.modules.documentviewer.engine.PdfThumbnailService
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class ExpoDocumentViewerModule : Module() {
  // Lazily created only on first module-level call (spec A11.8, A12.3).
  private val moduleScope by lazy { CoroutineScope(SupervisorJob() + Dispatchers.IO) }

  override fun definition() = ModuleDefinition {
    Name("ExpoDocumentViewer")

    AsyncFunction("getDocumentInfo") { uri: String, password: String?, promise: Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.reject("ENGINE_UNAVAILABLE", "Android context is not available", null)
        return@AsyncFunction
      }
      moduleScope.launch {
        try {
          val info = PdfMetadataHelper.getDocumentInfo(ctx, uri, password)
          promise.resolve(info.toMap())
        } catch (t: Throwable) {
          val mapped = ErrorMapper.map(t)
          promise.reject(mapped.code.wireName, mapped.message, null)
        }
      }
    }

    AsyncFunction("getThumbnail") { uri: String, page: Int, width: Int, password: String?, promise: Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.reject("ENGINE_UNAVAILABLE", "Android context is not available", null)
        return@AsyncFunction
      }
      moduleScope.launch {
        try {
          val thumb = PdfThumbnailService.renderThumbnail(ctx, uri, page, width, password)
          promise.resolve(thumb.toMap())
        } catch (t: Throwable) {
          val mapped = ErrorMapper.map(t)
          promise.reject(mapped.code.wireName, mapped.message, null)
        }
      }
    }

    View(DocumentView::class) {
      Events(
        "onLoad",
        "onFirstPageRendered",
        "onPageChange",
        "onScaleChange",
        "onPasswordRequired",
        "onSearchResult",
        "onSelectionChange",
        "onLinkPress",
        "onScrollIntent",
        "onTap",
        "onError"
      )

      Prop("sourceUri") { view: DocumentView, uri: String? ->
        view.setSourceUri(uri)
      }

      Prop("initialPage") { view: DocumentView, page: Int? ->
        view.setInitialPage(page)
      }

      Prop("contentInsets") { view: DocumentView, insets: Map<String, Double>? ->
        view.setContentInsets(insets)
      }

      Prop("minScale") { view: DocumentView, scale: Double? ->
        view.setMinScale(scale)
      }

      Prop("maxScale") { view: DocumentView, scale: Double? ->
        view.setMaxScale(scale)
      }

      Prop("scrollIntentThresholds") { view: DocumentView, thresholds: Map<String, Double>? ->
        view.setScrollIntentThresholds(thresholds)
      }

      Prop("accessibilityLabel") { view: DocumentView, label: String? ->
        view.setViewerAccessibilityLabel(label)
      }

      Prop("accessibilityHint") { view: DocumentView, hint: String? ->
        view.setViewerAccessibilityHint(hint)
      }

      AsyncFunction("goToPage") { view: DocumentView, page: Int, animated: Boolean ->
        view.goToPage(page, animated)
      }

      AsyncFunction("unlock") { view: DocumentView, password: String ->
        view.unlock(password)
      }

      AsyncFunction("search") { view: DocumentView, query: String, caseSensitive: Boolean ->
        view.search(query, caseSensitive)
      }

      AsyncFunction("nextMatch") { view: DocumentView ->
        view.nextMatch()
      }

      AsyncFunction("previousMatch") { view: DocumentView ->
        view.previousMatch()
      }

      AsyncFunction("clearSearch") { view: DocumentView ->
        view.clearSearch()
      }

      AsyncFunction("getSelectedText") { view: DocumentView ->
        view.getSelectedText()
      }

      AsyncFunction("getOutline") { view: DocumentView ->
        view.getOutline()
      }
    }
  }
}
