package expo.modules.documentviewer.engine

import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.os.SystemClock
import android.os.Trace
import android.util.SparseArray
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import androidx.pdf.Highlight
import androidx.pdf.PdfDocument
import androidx.pdf.PdfPoint
import androidx.pdf.PdfRect
import androidx.pdf.SandboxedPdfLoader
import androidx.pdf.content.ExternalLink
import androidx.pdf.content.PageMatchBounds
import androidx.pdf.selection.Selection
import androidx.pdf.selection.model.TextSelection
import androidx.pdf.view.PdfView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.max
import kotlin.math.roundToInt

// Pure Kotlin engine adapter over androidx.pdf.view.PdfView + SandboxedPdfLoader.
// Intentionally imports NO Expo or React Native classes (SDD section 3).

interface PdfEngineListener {
  fun onLoad(openId: Int, metadata: LoadMetadata)
  fun onFirstPageRendered(openId: Int, ms: Double)
  fun onPageChange(openId: Int, page: Int, pageCount: Int)
  fun onScaleChange(openId: Int, scale: Double)
  fun onPasswordRequired(openId: Int)
  fun onSearchResult(openId: Int, update: SearchUpdate)
  fun onSelectionChange(openId: Int, hasSelection: Boolean)
  fun onLinkPress(openId: Int, action: LinkAction)
  fun onError(openId: Int, error: EngineError)
}

private data class MatchRef(val page: Int, val bounds: PageMatchBounds)

class AndroidPdfEngine(
  private val context: Context,
  private val listener: PdfEngineListener,
) {
  val containerView: FrameLayout = FrameLayout(context)
  private val pdfView: PdfView = PdfView(context)
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  private val openIdCounter = AtomicInteger(0)
  private val destroyed = AtomicBoolean(false)

  @Volatile private var currentOpenId: Int = 0
  private var openJob: Job? = null
  private var searchJob: Job? = null
  private var activeFile: File? = null
  private var activeDocument: PdfDocument? = null
  private var pendingPasswordFile: File? = null
  private var cachedOutline: List<OutlineNode> = emptyList()

  private var openStartElapsedNanos: Long = 0L
  private var waitingForFirstPage = false
  private var firstPageListenerFired = false
  private var initialPage: Int = 0
  private var contentInsets: EdgeInsetsValue = EdgeInsetsValue.ZERO
  private var lastReportedPage: Int = -1
  private var lastReportedZoom: Float = -1f
  private var lastLinkEvent: LinkAction? = null
  private var lastLinkEventMs: Long = 0L

  // Search state
  private val searchGen = AtomicInteger(0)
  private var searchMatches: List<MatchRef> = emptyList()
  private var searchIndex: Int = -1
  private var searchActive = false

  private val firstContentListener = object : PdfView.OnFirstContentLoadListener {
    override fun onFirstContentLoad() {
      val id = currentOpenId
      if (destroyed.get() || !waitingForFirstPage || firstPageListenerFired) return
      val doc = activeDocument ?: return
      firstPageListenerFired = true
      waitingForFirstPage = false

      val elapsedMs = max(
        0.1,
        (((SystemClock.elapsedRealtimeNanos() - openStartElapsedNanos) / 1_000_000.0) * 100.0).roundToInt() / 100.0
      )
      Trace.beginSection("firstPage")
      Trace.endSection()

      listener.onFirstPageRendered(id, elapsedMs)
      val page = pdfView.firstVisiblePage.coerceIn(0, max(0, doc.pageCount - 1))
      lastReportedPage = page
      listener.onPageChange(id, page, doc.pageCount)
    }
  }

  private val viewportListener = object : PdfView.OnViewportChangedListener {
    override fun onViewportChanged(
      firstVisiblePage: Int,
      visiblePagesCount: Int,
      pageLocations: SparseArray<android.graphics.RectF>,
      zoomLevel: Float,
    ) {
      val id = currentOpenId
      val doc = activeDocument ?: return
      if (destroyed.get()) return
      // Avoid emitting onPageChange before onFirstPageRendered for the initial open (SDD 8.2 rule 2).
      if (!waitingForFirstPage) {
        val clamped = firstVisiblePage.coerceIn(0, max(0, doc.pageCount - 1))
        if (clamped != lastReportedPage) {
          lastReportedPage = clamped
          listener.onPageChange(id, clamped, doc.pageCount)
        }
      }
      if (zoomLevel != lastReportedZoom) {
        lastReportedZoom = zoomLevel
        listener.onScaleChange(id, zoomLevel.toDouble())
      }
    }
  }

  private val selectionListener = object : PdfView.OnSelectionChangedListener {
    override fun onSelectionChanged(selection: Selection?) {
      if (destroyed.get()) return
      val has = selection is TextSelection && selection.text.isNotEmpty()
      listener.onSelectionChange(currentOpenId, has)
    }
  }

  private val linkClickListener = object : PdfView.LinkClickListener {
    override fun onLinkClicked(externalLink: ExternalLink): Boolean {
      if (destroyed.get()) return true
      emitLinkOnce(LinkAction(url = externalLink.uri.toString(), page = null))
      // Always return true so the module never launches external URLs itself (spec A4.4).
      return true
    }
  }

  private var pendingTapPdfPoint: PdfPoint? = null

  private val tapDetector = GestureDetector(
    context,
    object : GestureDetector.SimpleOnGestureListener() {
      override fun onDown(e: MotionEvent): Boolean {
        // Snapshot the tapped PDF coordinates before PdfView can scroll on an internal GoTo link.
        pendingTapPdfPoint = pdfView.viewToPdfPoint(e.x, e.y)
        return false
      }

      override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
        val doc = activeDocument ?: return false
        val id = currentOpenId
        val pdfPoint = pendingTapPdfPoint ?: pdfView.viewToPdfPoint(e.x, e.y) ?: return false
        pendingTapPdfPoint = null
        scope.launch {
          try {
            val links = doc.getPageLinks(pdfPoint.pageNum)
            if (destroyed.get() || id != currentOpenId) return@launch
            // Check external links first
            for (ext in links.externalLinks) {
              if (ext.bounds.any { it.contains(pdfPoint.x, pdfPoint.y) }) {
                withContext(Dispatchers.Main) {
                  emitLinkOnce(LinkAction(url = ext.uri.toString(), page = null))
                }
                return@launch
              }
            }
            // Check internal GoTo links
            for (goto in links.gotoLinks) {
              if (goto.bounds.any { it.contains(pdfPoint.x, pdfPoint.y) }) {
                val targetPage = goto.destination.pageNumber
                withContext(Dispatchers.Main) {
                  emitLinkOnce(LinkAction(url = null, page = targetPage))
                }
                return@launch
              }
            }
          } catch (_: Throwable) {
            // Best-effort internal link detection.
          }
        }
        return false
      }
    }
  )

  init {
    containerView.setBackgroundColor(Color.WHITE)
    containerView.clipToPadding = false
    pdfView.setBackgroundColor(Color.WHITE)
    // Hide engine-owned fast scroll / page indicator chrome (spec principle 3, S1a).
    pdfView.fastScrollVisibility = PdfView.FastScrollVisibility.ALWAYS_HIDE
    pdfView.clipToPadding = false
    pdfView.addOnFirstContentLoadListener(firstContentListener)
    pdfView.addOnViewportChangedListener(viewportListener)
    pdfView.addOnSelectionChangedListener(selectionListener)
    pdfView.setLinkClickListener(linkClickListener)

    pdfView.setOnTouchListener { _: View, event: MotionEvent ->
      tapDetector.onTouchEvent(event)
      false
    }

    containerView.addView(
      pdfView,
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.MATCH_PARENT,
      )
    )
  }

  // MARK: - Props

  fun setInitialPage(page: Int) {
    initialPage = max(0, page)
  }

  fun setMinScale(scale: Double?) {
    if (scale != null && scale > 0.0) {
      pdfView.minZoom = scale.toFloat()
    }
  }

  fun setMaxScale(scale: Double?) {
    if (scale != null && scale > 0.0) {
      pdfView.maxZoom = scale.toFloat()
    }
  }

  fun setContentInsets(insets: EdgeInsetsValue) {
    contentInsets = insets
    val density = context.resources.displayMetrics.density
    pdfView.setPadding(
      (insets.left * density).roundToInt(),
      (insets.top * density).roundToInt(),
      (insets.right * density).roundToInt(),
      (insets.bottom * density).roundToInt(),
    )
  }

  fun setAccessibility(label: String?, hint: String?) {
    containerView.contentDescription = listOfNotNull(label, hint)
      .filter { it.isNotBlank() }
      .joinToString(". ")
      .ifBlank { null }
    pdfView.contentDescription = label
  }

  // MARK: - Open & Password

  fun open(uriString: String) {
    if (destroyed.get()) return
    val id = openIdCounter.incrementAndGet()
    currentOpenId = id

    cancelSearchInternal()
    openJob?.cancel()
    closeCurrentDocument()
    pendingPasswordFile = null
    cachedOutline = emptyList()
    lastReportedPage = -1
    waitingForFirstPage = false
    firstPageListenerFired = false
    openStartElapsedNanos = SystemClock.elapsedRealtimeNanos()

    openJob = scope.launch {
      Trace.beginSection("open")
      try {
        val file = PdfSignatureSniffer.resolveFile(uriString)
        PdfSignatureSniffer.validatePdfFile(file)
        if (isStale(id)) return@launch

        val loader = SandboxedPdfLoader(context.applicationContext)
        val doc = try {
          loader.openDocument(Uri.fromFile(file), null)
        } catch (t: Throwable) {
          val mapped = ErrorMapper.map(t, isUnlockAttempt = false)
          if (mapped.code == ViewerErrorCode.PASSWORD_REQUIRED) {
            withContext(Dispatchers.Main) {
              if (!isStale(id)) {
                pendingPasswordFile = file
                listener.onPasswordRequired(id)
              }
            }
            return@launch
          }
          throw mapped
        }

        if (isStale(id)) {
          runCatching { doc.close() }
          return@launch
        }

        finishOpenDocument(id, file, doc)
      } catch (_: CancellationException) {
        // Cancelled by newer open or unmount.
      } catch (t: Throwable) {
        val mapped = ErrorMapper.map(t)
        withContext(Dispatchers.Main) {
          if (!isStale(id)) {
            listener.onError(id, mapped)
          }
        }
      } finally {
        Trace.endSection()
      }
    }
  }

  fun unlock(password: String) {
    if (destroyed.get()) return
    val file = pendingPasswordFile ?: return
    val id = currentOpenId
    openJob?.cancel()
    openStartElapsedNanos = SystemClock.elapsedRealtimeNanos()

    // Password is never logged, persisted, or attached to errors (spec A3.3).
    val pw = password
    openJob = scope.launch {
      try {
        val loader = SandboxedPdfLoader(context.applicationContext)
        val doc = try {
          loader.openDocument(Uri.fromFile(file), pw)
        } catch (t: Throwable) {
          val mapped = ErrorMapper.map(t, isUnlockAttempt = true)
          withContext(Dispatchers.Main) {
            if (!isStale(id)) {
              listener.onError(id, mapped)
            }
          }
          return@launch
        }
        if (isStale(id)) {
          runCatching { doc.close() }
          return@launch
        }
        finishOpenDocument(id, file, doc)
      } catch (_: CancellationException) {
        // Cancelled.
      } catch (t: Throwable) {
        val mapped = ErrorMapper.map(t, isUnlockAttempt = true)
        withContext(Dispatchers.Main) {
          if (!isStale(id)) {
            listener.onError(id, mapped)
          }
        }
      }
    }
  }

  private suspend fun finishOpenDocument(id: Int, file: File, doc: PdfDocument) {
    val hasText = PdfMetadataHelper.hasTextLayer(doc)
    val outline = PdfOutlineParser.parse(file)
    val isForm = doc.formType != PdfDocument.PDF_FORM_TYPE_NONE
    if (isStale(id)) {
      runCatching { doc.close() }
      return
    }
    val metadata = LoadMetadata(
      pageCount = doc.pageCount,
      hasTextLayer = hasText,
      hasOutline = outline.isNotEmpty(),
      isForm = isForm,
    )
    withContext(Dispatchers.Main) {
      if (isStale(id)) {
        runCatching { doc.close() }
        return@withContext
      }
      pendingPasswordFile = null
      activeFile = file
      activeDocument = doc
      cachedOutline = outline
      waitingForFirstPage = true
      firstPageListenerFired = false
      pdfView.pdfDocument = doc
      if (initialPage > 0 && initialPage < doc.pageCount) {
        pdfView.scrollToPage(initialPage)
      }
      // SDD section 8.2 rule 2: onLoad -> onFirstPageRendered -> onPageChange(0)
      listener.onLoad(id, metadata)

      // Fallback timer in case OnFirstContentLoadListener does not re-fire on a laid-out view.
      pdfView.postDelayed({
        if (!destroyed.get() && !isStale(id) && waitingForFirstPage && !firstPageListenerFired && pdfView.width > 0 && pdfView.height > 0) {
          firstContentListener.onFirstContentLoad()
        }
      }, 400)
    }
  }

  // MARK: - Navigation & Outline

  fun goToPage(page: Int, @Suppress("UNUSED_PARAMETER") animated: Boolean) {
    val doc = activeDocument ?: return
    val id = currentOpenId
    if (destroyed.get() || page < 0 || page >= doc.pageCount) return
    pdfView.scrollToPage(page)
    if (lastReportedPage != page) {
      lastReportedPage = page
      listener.onPageChange(id, page, doc.pageCount)
    }
  }

  fun getOutline(): List<OutlineNode> = cachedOutline

  fun getSelectedText(): String? {
    val sel = pdfView.currentSelection
    return if (sel is TextSelection) sel.text.toString() else null
  }

  // MARK: - Search

  fun search(query: String, @Suppress("UNUSED_PARAMETER") caseSensitive: Boolean) {
    val doc = activeDocument ?: return
    val id = currentOpenId
    cancelSearchInternal()

    if (query.isEmpty()) {
      listener.onSearchResult(id, SearchUpdate(count = 0, index = -1, done = true))
      return
    }

    val gen = searchGen.incrementAndGet()
    searchActive = true
    searchMatches = emptyList()
    searchIndex = -1

    searchJob = scope.launch {
      Trace.beginSection("search")
      try {
        val collected = ArrayList<MatchRef>()
        val pageCount = doc.pageCount
        val chunkSize = 10
        var start = 0
        while (start < pageCount) {
          if (isStale(id) || searchGen.get() != gen) return@launch
          val end = minOf(pageCount - 1, start + chunkSize - 1)
          val sparse = doc.searchDocument(query, start..end)
          if (isStale(id) || searchGen.get() != gen) return@launch
          for (idx in 0 until sparse.size()) {
            val pageNum = sparse.keyAt(idx)
            val boundsList = sparse.valueAt(idx) ?: continue
            for (b in boundsList) {
              collected.add(MatchRef(page = pageNum, bounds = b))
            }
          }
          val isDone = end >= pageCount - 1
          val snapshot = collected.toList()
          withContext(Dispatchers.Main) {
            if (isStale(id) || searchGen.get() != gen || !searchActive) return@withContext
            searchMatches = snapshot
            if (searchMatches.isNotEmpty() && searchIndex == -1) {
              searchIndex = 0
            }
            applySearchHighlights()
            val reportIdx = if (searchMatches.isNotEmpty()) max(0, searchIndex) else -1
            listener.onSearchResult(
              id,
              SearchUpdate(count = searchMatches.size, index = reportIdx, done = isDone)
            )
          }
          start = end + 1
        }
      } catch (_: CancellationException) {
        // Cancelled by clearSearch, new search, or unmount.
      } catch (_: Throwable) {
        val isActiveGen = !isStale(id) && searchGen.get() == gen && searchActive
        if (isActiveGen) {
          withContext(Dispatchers.Main) {
            listener.onSearchResult(id, SearchUpdate(count = 0, index = -1, done = true))
          }
        }
      } finally {
        Trace.endSection()
      }
    }
  }

  fun nextMatch() {
    if (destroyed.get() || !searchActive || searchMatches.isEmpty()) return
    searchIndex = (searchIndex + 1) % searchMatches.size
    focusCurrentMatch()
  }

  fun previousMatch() {
    if (destroyed.get() || !searchActive || searchMatches.isEmpty()) return
    searchIndex = (searchIndex - 1 + searchMatches.size) % searchMatches.size
    focusCurrentMatch()
  }

  fun clearSearch() {
    cancelSearchInternal()
  }

  private fun cancelSearchInternal() {
    searchGen.incrementAndGet()
    searchActive = false
    searchJob?.cancel()
    searchJob = null
    searchMatches = emptyList()
    searchIndex = -1
    pdfView.post {
      if (!destroyed.get() && pdfView.pdfDocument != null) {
        runCatching { pdfView.setHighlights(emptyList()) }
      }
    }
  }

  private fun applySearchHighlights() {
    val highlights = ArrayList<Highlight>()
    searchMatches.forEachIndexed { idx, match ->
      val color = if (idx == searchIndex) Color.argb(140, 255, 165, 0) else Color.argb(90, 255, 255, 0)
      for (rect in match.bounds.bounds) {
        highlights.add(Highlight(PdfRect(match.page, rect), color))
      }
    }
    pdfView.setHighlights(highlights)
    if (searchIndex in searchMatches.indices) {
      val current = searchMatches[searchIndex]
      val firstRect = current.bounds.bounds.firstOrNull()
      if (firstRect != null) {
        pdfView.scrollToPosition(PdfPoint(current.page, firstRect.left, firstRect.top))
      } else {
        pdfView.scrollToPage(current.page)
      }
    }
  }

  private fun focusCurrentMatch() {
    applySearchHighlights()
    listener.onSearchResult(
      currentOpenId,
      SearchUpdate(count = searchMatches.size, index = searchIndex, done = true)
    )
  }

  private fun emitLinkOnce(action: LinkAction) {
    val now = SystemClock.elapsedRealtime()
    if (lastLinkEvent == action && now - lastLinkEventMs < 250L) return
    lastLinkEvent = action
    lastLinkEventMs = now
    listener.onLinkPress(currentOpenId, action)
  }

  private fun closeCurrentDocument() {
    pdfView.pdfDocument = null
    activeDocument?.let { doc ->
      scope.launch { runCatching { doc.close() } }
    }
    activeDocument = null
    activeFile = null
  }

  private fun isStale(id: Int): Boolean = destroyed.get() || id != currentOpenId

  fun destroy() {
    if (!destroyed.compareAndSet(false, true)) return
    currentOpenId = openIdCounter.incrementAndGet()
    cancelSearchInternal()
    openJob?.cancel()
    pdfView.removeOnFirstContentLoadListener(firstContentListener)
    pdfView.removeOnViewportChangedListener(viewportListener)
    pdfView.removeOnSelectionChangedListener(selectionListener)
    pdfView.setLinkClickListener(null)
    pdfView.pdfDocument = null
    val docToClose = activeDocument
    activeDocument = null
    pendingPasswordFile = null
    scope.cancel()
    if (docToClose != null) {
      Thread { runCatching { docToClose.close() } }.start()
    }
  }
}
