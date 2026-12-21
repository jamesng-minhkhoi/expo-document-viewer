package expo.modules.documentviewer.engine

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.os.Trace
import androidx.pdf.PdfDocument
import androidx.pdf.SandboxedPdfLoader
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.roundToInt

// Pure Kotlin PDF metadata & thumbnail services (SDD section 3 & 7.3).
// Zero Expo or React Native imports.

object PdfMetadataHelper {
  private const val INSPECTION_LIMIT = 5

  suspend fun hasTextLayer(document: PdfDocument): Boolean {
    val limit = minOf(INSPECTION_LIMIT, document.pageCount)
    for (i in 0 until limit) {
      val content = try {
        document.getPageContent(i)
      } catch (_: Throwable) {
        null
      } ?: continue
      val hasNonBlank = content.textContents.any { it.text.isNotBlank() }
      if (hasNonBlank) return true
    }
    return false
  }

  suspend fun getDocumentInfo(
    context: Context,
    uriString: String,
    password: String?,
  ): DocumentInfoOutput {
    val file = PdfSignatureSniffer.resolveFile(uriString)
    PdfSignatureSniffer.validatePdfFile(file)
    val loader = SandboxedPdfLoader(context.applicationContext)
    val doc = try {
      loader.openDocument(Uri.fromFile(file), password)
    } catch (t: Throwable) {
      throw ErrorMapper.map(t, isUnlockAttempt = !password.isNullOrEmpty())
    }
    doc.use { pdf ->
      val sizes = ArrayList<PageSizeValue>(pdf.pageCount)
      for (i in 0 until pdf.pageCount) {
        val info = pdf.getPageInfo(i)
        sizes.add(PageSizeValue(info.width.toDouble(), info.height.toDouble()))
      }
      return DocumentInfoOutput(
        pageCount = pdf.pageCount,
        pageSizes = sizes,
        hasTextLayer = hasTextLayer(pdf),
      )
    }
  }
}

object PdfThumbnailService {
  // Single-threaded dispatcher because PdfRenderer allows only one open page at a time (SDD 7.3).
  private val renderDispatcher = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "edv-thumbnail-renderer").apply { isDaemon = true }
  }.asCoroutineDispatcher()

  suspend fun renderThumbnail(
    context: Context,
    uriString: String,
    page: Int,
    width: Int,
    password: String?,
  ): ThumbnailOutput = withContext(renderDispatcher) {
    Trace.beginSection("thumbnail")
    try {
      val file = PdfSignatureSniffer.resolveFile(uriString)
      PdfSignatureSniffer.validatePdfFile(file)
      if (page < 0) {
        throw EngineError(ViewerErrorCode.INTERNAL, "Page index must be non-negative")
      }
      val targetWidth = max(1, width)

      val bitmap = if (password.isNullOrEmpty()) {
        renderWithPdfRenderer(file, page, targetWidth)
      } else {
        // Password-protected thumbnails go through SandboxedPdfLoader across API 28+.
        renderWithSandboxedLoader(context, file, page, targetWidth, password)
      }

      try {
        val cacheDir = ensureCacheDir(context)
        val outFile = File(cacheDir, "thumb_${UUID.randomUUID()}.jpg")
        FileOutputStream(outFile).use { fos ->
          bitmap.compress(Bitmap.CompressFormat.JPEG, 82, fos)
        }
        ThumbnailOutput(
          uri = Uri.fromFile(outFile).toString(),
          width = bitmap.width,
          height = bitmap.height,
        )
      } finally {
        bitmap.recycle()
      }
    } finally {
      Trace.endSection()
    }
  }

  private fun renderWithPdfRenderer(file: File, pageIndex: Int, targetWidth: Int): Bitmap {
    val pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
      ?: throw EngineError(ViewerErrorCode.FILE_NOT_FOUND, "Could not open file descriptor")
    pfd.use {
      val renderer = try {
        PdfRenderer(it)
      } catch (t: Throwable) {
        throw ErrorMapper.map(t)
      }
      renderer.use { r ->
        if (pageIndex >= r.pageCount) {
          throw EngineError(ViewerErrorCode.INTERNAL, "Requested page index is out of range")
        }
        r.openPage(pageIndex).use { page ->
          val aspect = if (page.width > 0) page.height.toFloat() / page.width.toFloat() else 1.294f
          val targetHeight = max(1, (targetWidth * aspect).roundToInt())
          val bmp = Bitmap.createBitmap(targetWidth, targetHeight, Bitmap.Config.ARGB_8888)
          val canvas = Canvas(bmp)
          canvas.drawColor(Color.WHITE)
          page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
          return bmp
        }
      }
    }
  }

  private suspend fun renderWithSandboxedLoader(
    context: Context,
    file: File,
    pageIndex: Int,
    targetWidth: Int,
    password: String,
  ): Bitmap {
    val loader = SandboxedPdfLoader(context.applicationContext)
    val doc = try {
      loader.openDocument(Uri.fromFile(file), password)
    } catch (t: Throwable) {
      throw ErrorMapper.map(t, isUnlockAttempt = true)
    }
    doc.use { pdf ->
      if (pageIndex >= pdf.pageCount) {
        throw EngineError(ViewerErrorCode.INTERNAL, "Requested page index is out of range")
      }
      val info = pdf.getPageInfo(pageIndex)
      val aspect = if (info.width > 0) info.height.toFloat() / info.width.toFloat() else 1.294f
      val targetHeight = max(1, (targetWidth * aspect).roundToInt())
      pdf.getPageBitmapSource(pageIndex).use { source ->
        return source.getBitmap(android.util.Size(targetWidth, targetHeight))
      }
    }
  }

  private fun ensureCacheDir(context: Context): File {
    val dir = File(context.cacheDir, "expo-document-viewer")
    if (!dir.exists()) {
      dir.mkdirs()
    }
    return dir
  }
}
