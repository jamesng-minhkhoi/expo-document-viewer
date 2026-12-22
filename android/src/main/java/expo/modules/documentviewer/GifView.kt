package expo.modules.documentviewer

import android.content.Context
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.RectF
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.Drawable
import android.os.SystemClock
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.widget.ImageView
import expo.modules.documentviewer.engine.EngineError
import expo.modules.documentviewer.engine.PdfSignatureSniffer
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.IOException
import kotlin.math.max
import kotlin.math.min
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Plays a GIF with pinch and double-tap zoom. The system decodes frames as they are needed. */
class GifView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onReady by EventDispatcher()
  private val onScaleChange by EventDispatcher()
  private val onTap by EventDispatcher()
  private val onFail by EventDispatcher()

  private val image = ImageView(context).apply { scaleType = ImageView.ScaleType.MATRIX }
  private val density = resources.displayMetrics.density
  private val scope: CoroutineScope = MainScope()
  private var job: Job? = null
  private var uri: String? = null
  private var insets = RectF()
  private var maxScale = 4f
  private var scale = 1f
  private var panX = 0f
  private var panY = 0f

  private val pinch = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
    override fun onScale(d: ScaleGestureDetector): Boolean {
      zoomTo(scale * d.scaleFactor, d.focusX, d.focusY)
      return true
    }

    override fun onScaleEnd(d: ScaleGestureDetector) = reportScale()
  })

  private val gestures = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
    override fun onDown(e: MotionEvent) = true

    override fun onScroll(e1: MotionEvent?, e2: MotionEvent, dx: Float, dy: Float): Boolean {
      if (pinch.isInProgress) return false
      panX -= dx
      panY -= dy
      place()
      return true
    }

    override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
      onTap(mapOf("x" to e.x / density, "y" to e.y / density))
      return true
    }

    override fun onDoubleTap(e: MotionEvent): Boolean {
      zoomTo(if (scale > 1.01f) 1f else min(2f, maxScale), e.x, e.y)
      reportScale()
      return true
    }
  })

  init {
    setBackgroundColor(android.graphics.Color.WHITE)
    addView(image, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  fun setSourceUri(next: String?) {
    if (next == null || next == uri) return
    uri = next
    play(next)
  }

  fun setContentInsets(v: Map<String, Double>?) {
    val px = { side: String -> ((v?.get(side) ?: 0.0) * density).toFloat() }
    insets = RectF(px("left"), px("top"), px("right"), px("bottom"))
    place()
  }

  fun setMaxScale(v: Double?) {
    maxScale = max(1f, (v ?: 4.0).toFloat())
  }

  fun setLabel(label: String?) {
    image.contentDescription = label
  }

  private fun play(uri: String) {
    job?.cancel()
    val started = SystemClock.elapsedRealtimeNanos()
    job = scope.launch {
      val drawable: Drawable = try {
        withContext(Dispatchers.IO) { ImageDecoder.decodeDrawable(ImageDecoder.createSource(PdfSignatureSniffer.resolveFile(uri))) }
      } catch (_: IOException) {
        onFail(mapOf("code" to "CORRUPT", "message" to "Picture could not be read"))
        return@launch
      } catch (e: EngineError) {
        onFail(mapOf("code" to e.code.wireName, "message" to e.message))
        return@launch
      }
      image.setImageDrawable(drawable)
      scale = 1f
      place()
      (drawable as? AnimatedImageDrawable)?.start()
      onReady(mapOf("uri" to uri, "ms" to (SystemClock.elapsedRealtimeNanos() - started) / 1e6))
    }
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    super.onLayout(changed, l, t, r, b)
    if (changed) place()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    val drawable = image.drawable
    // Detached before the first frame: that load was cancelled, so start again.
    if (drawable == null) uri?.let(::play) else (drawable as? AnimatedImageDrawable)?.start()
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    job?.cancel()
    (image.drawable as? AnimatedImageDrawable)?.stop()
  }

  override fun onInterceptTouchEvent(e: MotionEvent) = true

  override fun onTouchEvent(e: MotionEvent): Boolean {
    if (scale > 1f || e.pointerCount > 1) parent?.requestDisallowInterceptTouchEvent(true)
    pinch.onTouchEvent(e)
    gestures.onTouchEvent(e)
    return true
  }

  private fun zoomTo(next: Float, x: Float, y: Float) {
    val target = next.coerceIn(1f, maxScale)
    val by = target / scale
    val cx = insets.left + (width - insets.left - insets.right) / 2
    val cy = insets.top + (height - insets.top - insets.bottom) / 2
    panX = (x - cx) * (1 - by) + panX * by
    panY = (y - cy) * (1 - by) + panY * by
    scale = target
    place()
  }

  /** Fits the picture between the insets, then applies zoom and a pan that never leaves a gap. */
  private fun place() {
    val d = image.drawable ?: return
    val w = width - insets.left - insets.right
    val h = height - insets.top - insets.bottom
    if (w <= 0 || h <= 0 || d.intrinsicWidth <= 0) return
    val size = min(w / d.intrinsicWidth, h / d.intrinsicHeight) * scale
    val roomX = max(0f, (d.intrinsicWidth * size - w) / 2)
    val roomY = max(0f, (d.intrinsicHeight * size - h) / 2)
    panX = panX.coerceIn(-roomX, roomX)
    panY = panY.coerceIn(-roomY, roomY)
    image.imageMatrix = Matrix().apply {
      setScale(size, size)
      postTranslate(insets.left + (w - d.intrinsicWidth * size) / 2 + panX, insets.top + (h - d.intrinsicHeight * size) / 2 + panY)
    }
  }

  private fun reportScale() = onScaleChange(mapOf("scale" to scale.toDouble()))
}
