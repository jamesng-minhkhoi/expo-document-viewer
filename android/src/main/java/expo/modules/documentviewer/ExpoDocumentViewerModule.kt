package expo.modules.documentviewer

import expo.modules.documentviewer.convert.DocumentConverter
import expo.modules.documentviewer.convert.PageSetup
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

  private fun convert(promise: Promise, work: suspend (DocumentConverter) -> Any?) {
    val ctx = appContext.reactContext
    if (ctx == null) {
      promise.reject("ENGINE_UNAVAILABLE", "Android context is not available", null)
      return
    }
    moduleScope.launch {
      try {
        promise.resolve(work(DocumentConverter(ctx)))
      } catch (t: Throwable) {
        val mapped = ErrorMapper.map(t)
        promise.reject(mapped.code.wireName, mapped.message, null)
      }
    }
  }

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

    // Converting other file types

    AsyncFunction("identify") { uri: String, promise: Promise -> convert(promise) { it.identify(uri) } }

    AsyncFunction("imageToPdf") { uri: String, key: String, promise: Promise -> convert(promise) { it.imageToPdf(uri, key) } }

    AsyncFunction("readText") { uri: String, format: String, promise: Promise -> convert(promise) { it.readText(uri, format) } }

    AsyncFunction("unpack") { uri: String, key: String, promise: Promise ->
      convert(promise) {
        try {
          it.unpack(uri, key)
        } catch (t: Throwable) {
          it.removeWorkFolder(key)
          throw t
        }
      }
    }

    AsyncFunction("htmlToPdf") { html: String, key: String, page: Map<String, Double>, truncated: Boolean, promise: Promise ->
      val side = { name: String -> page[name] ?: 0.0 }
      convert(promise) {
        it.htmlToPdf(html, key, PageSetup(side("width"), side("height"), side("top"), side("right"), side("bottom"), side("left")), truncated)
      }
    }

    AsyncFunction("clearConvertedFiles") { promise: Promise -> convert(promise) { it.clear() } }

    View(DocumentView::class) {
      OnViewDestroys { view: DocumentView -> view.destroy() }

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

    // The first view is the module's default, so this one stays second.
    View(GifView::class) {
      Name("GifView")
      Events("onReady", "onScaleChange", "onTap", "onFail")
      Prop("sourceUri") { view: GifView, uri: String? -> view.setSourceUri(uri) }
      Prop("contentInsets") { view: GifView, insets: Map<String, Double>? -> view.setContentInsets(insets) }
      Prop("maxScale") { view: GifView, scale: Double? -> view.setMaxScale(scale) }
      Prop("accessibilityLabel") { view: GifView, label: String? -> view.setLabel(label) }
    }
  }
}
