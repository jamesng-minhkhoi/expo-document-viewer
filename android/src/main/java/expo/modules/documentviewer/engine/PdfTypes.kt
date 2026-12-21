package expo.modules.documentviewer.engine

import android.net.Uri
import java.io.File
import java.io.FileInputStream
import java.io.IOException

// Pure Kotlin engine types (SDD section 3).
// Intentionally imports NO Expo or React Native classes.

enum class ViewerErrorCode(val wireName: String) {
  FILE_NOT_FOUND("FILE_NOT_FOUND"),
  NOT_A_PDF("NOT_A_PDF"),
  CORRUPT("CORRUPT"),
  PASSWORD_REQUIRED("PASSWORD_REQUIRED"),
  WRONG_PASSWORD("WRONG_PASSWORD"),
  UNSUPPORTED_FORMAT("UNSUPPORTED_FORMAT"),
  UNSUPPORTED_FEATURE("UNSUPPORTED_FEATURE"),
  OUT_OF_MEMORY("OUT_OF_MEMORY"),
  ENGINE_UNAVAILABLE("ENGINE_UNAVAILABLE"),
  CANCELLED("CANCELLED"),
  INTERNAL("INTERNAL"),
}

class EngineError(val code: ViewerErrorCode, override val message: String) : Exception(message)

data class EdgeInsetsValue(
  val top: Double = 0.0,
  val bottom: Double = 0.0,
  val left: Double = 0.0,
  val right: Double = 0.0,
) {
  companion object {
    val ZERO = EdgeInsetsValue()
  }
}

data class OutlineNode(
  val title: String,
  val page: Int,
  val children: List<OutlineNode> = emptyList(),
) {
  fun toMap(): Map<String, Any> = mapOf(
    "title" to title,
    "page" to page,
    "children" to children.map { it.toMap() },
  )
}

data class PageSizeValue(val w: Double, val h: Double) {
  fun toMap(): Map<String, Any> = mapOf("w" to w, "h" to h)
}

data class DocumentInfoOutput(
  val pageCount: Int,
  val pageSizes: List<PageSizeValue>,
  val hasTextLayer: Boolean,
) {
  fun toMap(): Map<String, Any> = mapOf(
    "pageCount" to pageCount,
    "pageSizes" to pageSizes.map { it.toMap() },
    "hasTextLayer" to hasTextLayer,
  )
}

data class ThumbnailOutput(
  val uri: String,
  val width: Int,
  val height: Int,
) {
  fun toMap(): Map<String, Any> = mapOf(
    "uri" to uri,
    "width" to width,
    "height" to height,
  )
}

data class LoadMetadata(
  val pageCount: Int,
  val hasTextLayer: Boolean,
  val hasOutline: Boolean,
  val isForm: Boolean,
)

data class SearchUpdate(
  val count: Int,
  val index: Int,
  val done: Boolean,
)

data class LinkAction(
  val url: String? = null,
  val page: Int? = null,
)

object PdfSignatureSniffer {
  private val PDF_HEADER = "%PDF-".toByteArray(Charsets.US_ASCII)
  private const val MAX_SNIFF_BYTES = 1024

  fun resolveFile(uriString: String): File {
    if (uriString.isBlank()) {
      throw EngineError(ViewerErrorCode.FILE_NOT_FOUND, "Document URI is empty")
    }
    val uri = Uri.parse(uriString)
    if (uri.scheme != "file") {
      throw EngineError(ViewerErrorCode.UNSUPPORTED_FORMAT, "Only local file:// URIs are supported")
    }
    val path = uri.path
    if (path.isNullOrBlank()) {
      throw EngineError(ViewerErrorCode.FILE_NOT_FOUND, "Document file path is empty")
    }
    return File(path)
  }

  fun validatePdfFile(file: File) {
    if (!file.exists() || !file.isFile) {
      throw EngineError(ViewerErrorCode.FILE_NOT_FOUND, "Document file was not found")
    }
    if (file.length() == 0L) {
      throw EngineError(ViewerErrorCode.CORRUPT, "Document file is empty")
    }
    val buffer = ByteArray(MAX_SNIFF_BYTES)
    val bytesRead = try {
      FileInputStream(file).use { it.read(buffer) }
    } catch (_: IOException) {
      throw EngineError(ViewerErrorCode.FILE_NOT_FOUND, "Document file could not be opened")
    }
    if (bytesRead <= 0) {
      throw EngineError(ViewerErrorCode.CORRUPT, "Document file is empty")
    }
    if (!containsSubsequence(buffer, bytesRead, PDF_HEADER)) {
      throw EngineError(ViewerErrorCode.NOT_A_PDF, "File does not contain a PDF header signature")
    }
  }

  private fun containsSubsequence(haystack: ByteArray, length: Int, needle: ByteArray): Boolean {
    if (needle.isEmpty() || length < needle.size) return false
    val maxStart = length - needle.size
    outer@ for (i in 0..maxStart) {
      for (j in needle.indices) {
        if (haystack[i + j] != needle[j]) continue@outer
      }
      return true
    }
    return false
  }
}

object ErrorMapper {
  fun map(error: Throwable, isUnlockAttempt: Boolean = false): EngineError {
    if (error is EngineError) return error
    if (error is OutOfMemoryError) {
      return EngineError(ViewerErrorCode.OUT_OF_MEMORY, "Insufficient memory to open document")
    }
    val name = error::class.java.simpleName
    if (name == "PdfPasswordException") {
      return if (isUnlockAttempt) {
        EngineError(ViewerErrorCode.WRONG_PASSWORD, "Incorrect document password")
      } else {
        EngineError(ViewerErrorCode.PASSWORD_REQUIRED, "Document requires a password")
      }
    }
    if (error is SecurityException) {
      return if (isUnlockAttempt) {
        EngineError(ViewerErrorCode.WRONG_PASSWORD, "Incorrect document password")
      } else {
        EngineError(ViewerErrorCode.CORRUPT, "Document could not be accessed ($name)")
      }
    }
    if (error is IOException || error is IllegalArgumentException || error is IllegalStateException) {
      return EngineError(ViewerErrorCode.CORRUPT, "PDF document could not be parsed ($name)")
    }
    return EngineError(ViewerErrorCode.INTERNAL, "Unexpected document engine error ($name)")
  }
}
