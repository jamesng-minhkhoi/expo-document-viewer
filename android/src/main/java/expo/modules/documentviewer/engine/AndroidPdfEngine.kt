package expo.modules.documentviewer.engine

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.os.SystemClock
import android.os.Trace
import android.util.SparseArray
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.animation.DecelerateInterpolator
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
import kotlin.math.abs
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
  fun onScrollIntent(openId: Int, intent: ScrollIntent)
  fun onTap(openId: Int, x: Double, y: Double)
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

  private var scrollAnimator: ValueAnimator? = null

  /** True from the start of a programmatic jump until it, or its animation, ends. */
  private var programmaticScroll = false

  /** A page PdfView could not scroll to yet because it is still measuring pages; aligned on arrival. */
  private var pendingAlignPage: Int = -1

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
      val page = currentPage(doc.pageCount)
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
      // Pages passed during a programmatic scroll are not reported.
      val pending = pendingAlignPage
      if (pending >= 0 && !programmaticScroll && isPageVisible(pending)) {
        pendingAlignPage = -1
        alignPageTop(pending)
      }
      if (!waitingForFirstPage && !programmaticScroll && pendingAlignPage < 0) {
        val clamped = currentPage(doc.pageCount)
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

  // Scroll intent and page taps, for hosts that hide their own bars
  private val density = context.resources.displayMetrics.density
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
  private val scrollIntent = ScrollIntentTracker()

  /** True from the finger passing the touch slop until the next touch, so it covers the fling. */
  private var userScroll = false
  private var multiTouch = false
  private var touchDownY = 0f
  private var scrollZoom = -1f
  private var lastUserScrollMs = 0L
  private var tapBlocked = false

  private fun trackScroll(scrollY: Int) {
    val offset = scrollY / density
    val atTop = !pdfView.canScrollVertically(-1)
    val atEnd = !pdfView.canScrollVertically(1)
    val zoomed = pdfView.zoom != scrollZoom
    scrollZoom = pdfView.zoom
    if (destroyed.get() || programmaticScroll || waitingForFirstPage || activeDocument == null) {
      scrollIntent.reset(offset, atTop, atEnd)
    } else if (!userScroll || multiTouch || zoomed) {
      scrollIntent.rebase(offset, atTop, atEnd)
    } else {
      lastUserScrollMs = SystemClock.uptimeMillis()
      scrollIntent.onUserScroll(offset, atTop, atEnd)?.let { listener.onScrollIntent(currentOpenId, it) }
    }
  }

  private fun trackTouch(event: MotionEvent) {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        userScroll = false
        multiTouch = false
        touchDownY = event.y
      }
      MotionEvent.ACTION_POINTER_DOWN -> multiTouch = true
      MotionEvent.ACTION_MOVE -> if (abs(event.y - touchDownY) > touchSlop) userScroll = true
    }
  }

  private fun emitTap(x: Float, y: Float) = listener.onTap(currentOpenId, (x / density).toDouble(), (y / density).toDouble())

  private val tapDetector = GestureDetector(
    context,
    object : GestureDetector.SimpleOnGestureListener() {
      override fun onDown(e: MotionEvent): Boolean {
        // Snapshot the tapped PDF coordinates before PdfView can scroll on an internal GoTo link.
        pendingTapPdfPoint = pdfView.viewToPdfPoint(e.x, e.y)
        // Clearing a selection or stopping a fling is not a page tap.
        tapBlocked = pdfView.currentSelection != null ||
          SystemClock.uptimeMillis() - lastUserScrollMs < SCROLL_STOP_WINDOW_MS
        return false
      }

      override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
        val doc = activeDocument ?: return false
        val id = currentOpenId
        val x = e.x
        val y = e.y
        val blocked = tapBlocked || waitingForFirstPage
        val pdfPoint = pendingTapPdfPoint ?: pdfView.viewToPdfPoint(e.x, e.y)
        pendingTapPdfPoint = null
        if (pdfPoint == null) { // the margin around the page
          if (!blocked) emitTap(e.x, e.y)
          return false
        }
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
          withContext(Dispatchers.Main) {
            if (!blocked && !isStale(id)) emitTap(x, y)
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

    // The page-number label is still drawn while scrolling with ALWAYS_HIDE; the host owns page UI, so park it off screen.
    pdfView.fastScrollPageIndicatorMarginEnd = -OFFSCREEN_PX

    pdfView.setOnTouchListener { _: View, event: MotionEvent ->
      if (event.actionMasked == MotionEvent.ACTION_DOWN) {
        pendingAlignPage = -1
        stopScrollAnimation()
      }
      trackTouch(event)
      tapDetector.onTouchEvent(event)
      false
    }

    pdfView.setOnScrollChangeListener { _, _, scrollY, _, _ -> trackScroll(scrollY) }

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

  fun setScrollIntentThresholds(down: Double?, up: Double?) {
    scrollIntent.downThreshold = (down ?: 24.0).toFloat()
    scrollIntent.upThreshold = (up ?: 12.0).toFloat()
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
    pendingAlignPage = -1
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
        jumpToPage(initialPage)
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

  fun goToPage(page: Int, animated: Boolean) {
    val doc = activeDocument ?: return
    val id = currentOpenId
    if (destroyed.get() || page < 0 || page >= doc.pageCount) return
    scroll(animated) { jumpToPage(page) }
    if (lastReportedPage != page) {
      lastReportedPage = page
      listener.onPageChange(id, page, doc.pageCount)
    }
  }

  /** PdfView.scrollToPage centers the page; put its top edge at the content inset instead, as on iOS. */
  private fun jumpToPage(page: Int) {
    pdfView.scrollToPage(page)
    if (isPageVisible(page)) {
      alignPageTop(page)
    } else {
      pendingAlignPage = page
    }
  }

  private fun isPageVisible(page: Int): Boolean {
    val first = pdfView.firstVisiblePage
    return page >= first && page < first + pdfView.visiblePagesCount
  }

  private fun alignPageTop(page: Int) {
    val top = pdfView.pdfToViewPoint(PdfPoint(page, 0f, 0f))?.y ?: return
    pdfView.scrollBy(0, top.roundToInt() - pdfView.paddingTop)
  }

  /** The first page with something below the top inset; pages only behind the host's header do not count. */
  private fun currentPage(pageCount: Int): Int {
    var page = pdfView.firstVisiblePage
    val last = page + pdfView.visiblePagesCount - 1
    while (page < last) {
      val nextTop = pdfView.pdfToViewPoint(PdfPoint(page + 1, 0f, 0f))?.y ?: break
      if (nextTop > pdfView.paddingTop + PAGE_EDGE_TOLERANCE_PX) break
      page++
    }
    return page.coerceIn(0, max(0, pageCount - 1))
  }

  /**
   * PdfView only jumps. To animate, let it jump to find the destination, then return to the start
   * (or near the destination for long distances) and scroll there within the same frame.
   */
  private fun scroll(animated: Boolean, onEnd: () -> Unit = {}, jump: () -> Unit) {
    stopScrollAnimation()
    pendingAlignPage = -1
    programmaticScroll = true
    userScroll = false
    val from = pdfView.scrollY
    jump()
    val to = pdfView.scrollY
    if (!animated || from == to || !pdfView.isAttachedToWindow || !ValueAnimator.areAnimatorsEnabled()) {
      programmaticScroll = false
      onEnd()
      return
    }
    val maxTravel = (pdfView.height * 1.5f).roundToInt()
    val start = if (abs(to - from) <= maxTravel) from else if (to > from) to - maxTravel else to + maxTravel
    val animator = ValueAnimator.ofInt(start, to)
    animator.duration = SCROLL_DURATION_MS
    animator.interpolator = DecelerateInterpolator(1.5f)
    animator.addUpdateListener { pdfView.scrollTo(pdfView.scrollX, it.animatedValue as Int) }
    animator.addListener(object : AnimatorListenerAdapter() {
      override fun onAnimationEnd(animation: Animator) {
        if (scrollAnimator !== animation) return
        scrollAnimator = null
        programmaticScroll = false
        onEnd()
      }
    })
    scrollAnimator = animator
    pdfView.scrollTo(pdfView.scrollX, start)
    animator.start()
  }

  private fun stopScrollAnimation() {
    val running = scrollAnimator ?: return
    scrollAnimator = null
    programmaticScroll = false
    running.cancel()
  }

  private fun reportVisiblePage() {
    val doc = activeDocument ?: return
    if (destroyed.get() || waitingForFirstPage) return
    val page = currentPage(doc.pageCount)
    if (page != lastReportedPage) {
      lastReportedPage = page
      listener.onPageChange(currentOpenId, page, doc.pageCount)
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

  private fun applySearchHighlights(animated: Boolean = false) {
    val highlights = ArrayList<Highlight>()
    searchMatches.forEachIndexed { idx, match ->
      val color = if (idx == searchIndex) CURRENT_MATCH_COLOR else MATCH_COLOR
      for (rect in match.bounds.bounds) {
        highlights.add(Highlight(PdfRect(match.page, rect), color))
      }
    }
    pdfView.setHighlights(highlights)
    if (searchIndex in searchMatches.indices) {
      val current = searchMatches[searchIndex]
      val firstRect = current.bounds.bounds.firstOrNull()
      scroll(animated, onEnd = { reportVisiblePage() }) {
        if (firstRect != null) {
          pdfView.scrollToPosition(PdfPoint(current.page, firstRect.left, firstRect.top))
        } else {
          jumpToPage(current.page)
        }
      }
    }
  }

  private fun focusCurrentMatch() {
    applySearchHighlights(animated = true)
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
    stopScrollAnimation()
    pdfView.pdfDocument = null
    activeDocument?.let { doc ->
      scope.launch { runCatching { doc.close() } }
    }
    activeDocument = null
    activeFile = null
  }

  private fun isStale(id: Int): Boolean = destroyed.get() || id != currentOpenId

  /** Off screen: nothing may keep animating. */
  fun pause() = stopScrollAnimation()

  fun destroy() {
    if (!destroyed.compareAndSet(false, true)) return
    currentOpenId = openIdCounter.incrementAndGet()
    cancelSearchInternal()
    stopScrollAnimation()
    openJob?.cancel()
    pdfView.removeOnFirstContentLoadListener(firstContentListener)
    pdfView.removeOnViewportChangedListener(viewportListener)
    pdfView.removeOnSelectionChangedListener(selectionListener)
    pdfView.setLinkClickListener(null)
    pdfView.setOnScrollChangeListener(null)
    pdfView.pdfDocument = null
    val docToClose = activeDocument
    activeDocument = null
    pendingPasswordFile = null
    scope.cancel()
    if (docToClose != null) {
      Thread { runCatching { docToClose.close() } }.start()
    }
  }

  private companion object {
    /** Rounding slack when comparing a page edge with the inset. */
    private const val PAGE_EDGE_TOLERANCE_PX = 2f

    const val SCROLL_DURATION_MS = 350L

    /** A touch this soon after scroll movement is stopping the scroll, not tapping the page. */
    const val SCROLL_STOP_WINDOW_MS = 80L
    const val OFFSCREEN_PX = 10_000

    // Opaque on purpose: PdfView multiplies highlights onto the page, so alpha darkens them.
    val MATCH_COLOR = Color.rgb(255, 240, 140)
    val CURRENT_MATCH_COLOR = Color.rgb(255, 184, 77)
  }
}
