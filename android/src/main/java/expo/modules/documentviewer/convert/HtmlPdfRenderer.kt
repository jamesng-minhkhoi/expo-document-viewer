package expo.modules.documentviewer.convert

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.print.PdfPrint
import android.print.PrintAttributes
import android.view.View
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import expo.modules.documentviewer.engine.EngineError
import expo.modules.documentviewer.engine.ViewerErrorCode
import java.io.File
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

data class PageSetup(val width: Double, val height: Double, val top: Double, val right: Double, val bottom: Double, val left: Double)

/** Prints HTML to a PDF in a web view that is never shown, runs no scripts and cannot reach the network. */
object HtmlPdfRenderer {
  private const val TIMEOUT_MS = 60_000L

  /**
   * WebView writes each letter as its own object, and PDFium then takes a page with a few short lines for vertical
   * writing: every letter becomes a line and search finds nothing. An unseen private-use character at the foot of each
   * page makes the text as tall as the page, which settles it as horizontal. It has to be drawn last, because Android
   * stops reading a page's text at a character it cannot name.
   */
  private const val PAGE_MARK =
    "<div style=\"position:fixed;left:0;bottom:0;font:4px/1 sans-serif;color:rgba(255,255,255,.01)\">&#xE000;</div>"

  suspend fun render(context: Context, html: File, page: PageSetup, target: File) = withContext(Dispatchers.Main) {
    var webView: WebView? = null
    val out = ParcelFileDescriptor.open(target, ParcelFileDescriptor.MODE_CREATE or ParcelFileDescriptor.MODE_TRUNCATE or ParcelFileDescriptor.MODE_READ_WRITE)
    try {
      val view = try {
        WebView(context)
      } catch (t: Throwable) {
        throw EngineError(ViewerErrorCode.ENGINE_UNAVAILABLE, "Android System WebView is not available")
      }
      webView = view
      withTimeout(TIMEOUT_MS) {
        html.writeText(html.readText().replace("</body>", "$PAGE_MARK</body>"))
        load(view, html, page)
        print(view, page, out)
      }
    } catch (_: TimeoutCancellationException) {
      throw EngineError(ViewerErrorCode.INTERNAL, "Converting the document took too long")
    } finally {
      webView?.destroy()
      runCatching { out.close() }
    }
  }

  @SuppressLint("SetJavaScriptEnabled")
  private suspend fun load(view: WebView, html: File, page: PageSetup) = suspendCancellableCoroutine { next ->
    view.settings.apply {
      javaScriptEnabled = false
      blockNetworkLoads = true
      allowFileAccess = true
      @Suppress("DEPRECATION")
      allowFileAccessFromFileURLs = false
      textZoom = 100
    }
    view.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest) = true

      override fun onPageFinished(v: WebView, url: String?) {
        if (next.isActive) next.resume(Unit)
      }

      override fun onReceivedError(v: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (request.isForMainFrame && next.isActive) next.resumeWithException(EngineError(ViewerErrorCode.INTERNAL, "Document could not be laid out"))
      }

      override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
        if (next.isActive) next.resumeWithException(EngineError(ViewerErrorCode.OUT_OF_MEMORY, "Insufficient memory to convert the document"))
        return true
      }
    }
    val exact = { size: Double -> View.MeasureSpec.makeMeasureSpec(size.roundToInt(), View.MeasureSpec.EXACTLY) }
    view.measure(exact(page.width), exact(page.height))
    view.layout(0, 0, view.measuredWidth, view.measuredHeight)
    view.loadUrl(Uri.fromFile(html).toString())
  }

  private suspend fun print(view: WebView, page: PageSetup, out: ParcelFileDescriptor) = suspendCancellableCoroutine { next ->
    val mils = { points: Double -> (points / 72 * 1000).roundToInt() }
    val attributes = PrintAttributes.Builder()
      .setMediaSize(PrintAttributes.MediaSize("document", "document", mils(page.width), mils(page.height)))
      // WebView reads the margins in dots and writes them as points, so a dot has to be a point.
      .setResolution(PrintAttributes.Resolution("pdf", "pdf", 72, 72))
      .setMinMargins(PrintAttributes.Margins(mils(page.left), mils(page.top), mils(page.right), mils(page.bottom)))
      .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
      .build()
    PdfPrint.write(view.createPrintDocumentAdapter("document"), attributes, out) { error ->
      if (!next.isActive) return@write
      if (error == null) next.resume(Unit)
      else next.resumeWithException(EngineError(ViewerErrorCode.INTERNAL, "Document could not be laid out"))
    }
  }
}
