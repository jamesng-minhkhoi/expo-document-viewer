package expo.modules.documentviewer.convert

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.net.Uri
import expo.modules.documentviewer.engine.EngineError
import expo.modules.documentviewer.engine.PdfSignatureSniffer
import expo.modules.documentviewer.engine.ViewerErrorCode
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.util.Locale
import java.util.zip.ZipFile
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Turns files the PDF engine cannot open into PDFs in the cache folder. The original is only ever read.
 * Word, Excel and text files take a trip through the shared TypeScript readers, which produce HTML.
 */
class DocumentConverter(private val context: Context) {
  private val root = File(context.cacheDir, "expo-document-viewer/converted")

  // Identify

  fun identify(uri: String): Map<String, Any?> {
    val file = PdfSignatureSniffer.resolveFile(uri)
    val format = sniff(file)
    val id = "$VERSION|${file.path}|${file.length()}|${file.lastModified()}|$format"
    val key = MessageDigest.getInstance("SHA-256").digest(id.toByteArray()).joinToString("") { "%02x".format(it) }
    val truncated = pdfFile(key, true).exists()
    val pdf = pdfFile(key, truncated).takeIf { it.exists() }
    pdf?.setLastModified(System.currentTimeMillis())
    return mapOf("format" to format, "key" to key, "pdfUri" to pdf?.let { Uri.fromFile(it).toString() }, "truncated" to truncated)
  }

  private fun sniff(file: File): String {
    try {
      PdfSignatureSniffer.validatePdfFile(file)
      return "pdf"
    } catch (e: EngineError) {
      if (e.code != ViewerErrorCode.NOT_A_PDF) throw e
    }
    val head = file.inputStream().use { it.readAtMost(8192) }
    fun starts(want: IntArray) = head.size >= want.size && want.indices.all { head[it] == want[it].toByte() }
    fun has(text: String, at: Int = 0) = head.size >= at + text.length && text.indices.all { head[at + it] == text[it].code.toByte() }
    if (starts(intArrayOf(0xff, 0xd8, 0xff)) || starts(intArrayOf(0x89, 0x50, 0x4e, 0x47)) || (has("RIFF") && has("WEBP", 8))) return "image"
    if (has("ftyp", 4) && listOf("heic", "heix", "heim", "heis", "hevc", "mif1", "msf1").any { has(it, 8) }) return "image"
    if (has("GIF8")) return "gif"
    if (has("{\\rtf")) return "rtf"
    if (starts(intArrayOf(0x50, 0x4b, 0x03, 0x04))) {
      val names = openZip(file).use { zip -> zip.entries().asSequence().map { it.name }.toList() }
      if (names.any { it.startsWith("word/") && it.endsWith(".xml") }) return "docx"
      if (names.any { it.startsWith("xl/worksheets/") && it.endsWith(".xml") }) return "xlsx"
    } else if (isText(head)) {
      val ext = file.extension.lowercase(Locale.ROOT)
      // Text named .pdf is a broken PDF, not a text file.
      if (ext == "pdf") throw EngineError(ViewerErrorCode.NOT_A_PDF, "File does not contain a PDF header signature")
      return if (ext == "csv" || ext == "tsv") "csv" else "text"
    }
    throw EngineError(ViewerErrorCode.UNSUPPORTED_FORMAT, "This file type cannot be shown")
  }

  private fun isUtf16(b: ByteArray) = b.size >= 2 && ((b[0] == 0xff.toByte() && b[1] == 0xfe.toByte()) || (b[0] == 0xfe.toByte() && b[1] == 0xff.toByte()))

  private fun isText(head: ByteArray) = isUtf16(head) || head.none { it in 0..31 && it.toInt() !in setOf(9, 10, 12, 13, 27) }

  // Text and Office parts

  fun readText(uri: String, format: String): Map<String, Any> {
    val file = PdfSignatureSniffer.resolveFile(uri)
    if (format == "rtf") {
      if (file.length() > MAX_XML_BYTES) throw tooLarge()
      return mapOf("text" to file.readText(Charsets.ISO_8859_1), "truncated" to false)
    }
    var data = file.inputStream().use { it.readAtMost(MAX_TEXT_BYTES + 1) }
    val truncated = data.size > MAX_TEXT_BYTES
    // Cut at a line end, so no character is split.
    if (truncated) data.lastIndexOf('\n'.code.toByte()).takeIf { it > 0 }?.let { data = data.copyOf(it) }
    val text = when {
      isUtf16(data) -> String(data, Charsets.UTF_16)
      else -> {
        val from = if (data.size >= 3 && data[0] == 0xef.toByte() && data[1] == 0xbb.toByte() && data[2] == 0xbf.toByte()) 3 else 0
        try {
          Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(data, from, data.size - from)).toString()
        } catch (_: CharacterCodingException) {
          String(data, Charset.forName("windows-1252"))
        }
      }
    }
    return mapOf("text" to if (truncated) "$text\n…" else text, "truncated" to truncated)
  }

  fun unpack(uri: String, key: String): Map<String, String> {
    val work = workFolder(key)
    val files = HashMap<String, String>()
    var xml = 0
    var total = 0
    openZip(PdfSignatureSniffer.resolveFile(uri)).use { zip ->
      for (entry in zip.entries()) {
        val name = entry.name
        val part = isPart(name)
        if (!part && !isMedia(name)) continue
        // Counts what really comes out, whatever the entry claims.
        val data = zip.getInputStream(entry).use { it.readAtMost(MAX_UNPACKED_BYTES - total + 1) }
        total += data.size
        if (part) xml += data.size
        if (total > MAX_UNPACKED_BYTES || xml > MAX_XML_BYTES) throw tooLarge()
        if (part) {
          files[name] = String(data, if (isUtf16(data)) Charsets.UTF_16 else Charsets.UTF_8)
        } else {
          val target = File(work, name)
          if (!target.canonicalPath.startsWith(work.canonicalPath + File.separator)) continue
          target.parentFile?.mkdirs()
          target.writeBytes(data)
        }
      }
    }
    return files
  }

  private fun openZip(file: File) = try {
    ZipFile(file)
  } catch (_: IOException) {
    throw EngineError(ViewerErrorCode.CORRUPT, "Office file could not be unpacked")
  }

  private fun isPart(name: String) = (name.endsWith(".xml") || name.endsWith(".rels")) &&
    listOf("docProps/", "customXml/", "/theme/", "/glossary/", "/drawings/", "/charts/", "/header", "/footer", "/webSettings", "/calcChain").none { it in name }

  private fun isMedia(name: String) = name.startsWith("word/media/") && ".." !in name && "\\" !in name &&
    name.substringAfterLast('.').lowercase(Locale.ROOT) in setOf("png", "jpg", "jpeg", "gif", "bmp", "webp")

  private fun tooLarge() = EngineError(ViewerErrorCode.UNSUPPORTED_FORMAT, "This file is too large to convert on the phone")

  // Pictures

  fun imageToPdf(uri: String, key: String): String {
    val file = PdfSignatureSniffer.resolveFile(uri)
    val bitmap = try {
      ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
        val (w, h) = info.size.width to info.size.height
        val shrink = min(1.0, sqrt(MAX_PIXELS / (w.toDouble() * h)))
        if (shrink < 1) decoder.setTargetSize(maxOf(1, (w * shrink).toInt()), maxOf(1, (h * shrink).toInt()))
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
      }
    } catch (_: IOException) {
      throw EngineError(ViewerErrorCode.CORRUPT, "Picture could not be read")
    }
    val opaque = if (!bitmap.hasAlpha()) bitmap else Bitmap.createBitmap(bitmap.width, bitmap.height, Bitmap.Config.ARGB_8888).also {
      Canvas(it).apply { drawColor(Color.WHITE); drawBitmap(bitmap, 0f, 0f, null) }
      bitmap.recycle()
    }
    val jpeg = ByteArrayOutputStream().also { opaque.compress(Bitmap.CompressFormat.JPEG, 95, it) }.toByteArray()
    val (w, h) = opaque.width to opaque.height
    opaque.recycle()
    val scale = min(PAGE_WIDTH / w, MAX_PAGE_HEIGHT / h)
    return store(key, false) { it.writeBytes(jpegPdf(jpeg, w, h, w * scale, h * scale)) }
  }

  /** A one-page PDF that holds the JPEG as it is, so the picture is not compressed a second time. */
  private fun jpegPdf(jpeg: ByteArray, width: Int, height: Int, pageWidth: Double, pageHeight: Double): ByteArray {
    val w = "%.2f".format(Locale.ROOT, pageWidth)
    val h = "%.2f".format(Locale.ROOT, pageHeight)
    val draw = "q $w 0 0 $h 0 0 cm /I Do Q"
    val out = ByteArrayOutputStream(jpeg.size + 1024)
    val offsets = ArrayList<Int>()
    fun text(s: String) = out.write(s.toByteArray(Charsets.US_ASCII))
    fun obj(head: String, stream: ByteArray? = null) {
      offsets.add(out.size())
      text("${offsets.size} 0 obj\n$head\n")
      if (stream != null) {
        text("stream\n")
        out.write(stream)
        text("\nendstream\n")
      }
      text("endobj\n")
    }
    text("%PDF-1.4\n")
    obj("<</Type/Catalog/Pages 2 0 R>>")
    obj("<</Type/Pages/Kids[3 0 R]/Count 1>>")
    obj("<</Type/Page/Parent 2 0 R/MediaBox[0 0 $w $h]/Resources<</XObject<</I 5 0 R>>>>/Contents 4 0 R>>")
    obj("<</Length ${draw.length}>>", draw.toByteArray(Charsets.US_ASCII))
    obj("<</Type/XObject/Subtype/Image/Width $width/Height $height/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.size}>>", jpeg)
    val xref = out.size()
    text("xref\n0 6\n0000000000 65535 f \n")
    offsets.forEach { text("%010d 00000 n \n".format(Locale.ROOT, it)) }
    text("trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n$xref\n%%EOF\n")
    return out.toByteArray()
  }

  // HTML

  suspend fun htmlToPdf(html: String, key: String, page: PageSetup, truncated: Boolean): String {
    val work = workFolder(key)
    try {
      val source = File(work, "index.html").apply { writeText(html) }
      val pdf = File(work, "out.pdf")
      HtmlPdfRenderer.render(context, source, page, pdf)
      return store(key, truncated) { if (!pdf.renameTo(it)) pdf.copyTo(it, overwrite = true) }
    } finally {
      removeWorkFolder(key)
    }
  }

  // Files

  private fun workFolder(key: String): File {
    if (!KEY.matches(key)) throw EngineError(ViewerErrorCode.INTERNAL, "Invalid conversion key")
    return File(root, "work-$key").apply { mkdirs() }
  }

  fun removeWorkFolder(key: String) {
    if (KEY.matches(key)) File(root, "work-$key").deleteRecursively()
  }

  private fun pdfFile(key: String, truncated: Boolean) = File(root, key + (if (truncated) ".part" else "") + ".pdf")

  private fun store(key: String, truncated: Boolean, write: (File) -> Unit): String {
    if (!KEY.matches(key)) throw EngineError(ViewerErrorCode.INTERNAL, "Invalid conversion key")
    root.mkdirs()
    val target = pdfFile(key, truncated)
    val temp = File(root, "$key.tmp")
    write(temp)
    if (!temp.renameTo(target)) throw EngineError(ViewerErrorCode.INTERNAL, "Converted document could not be saved")
    trim(target)
    return Uri.fromFile(target).toString()
  }

  /** Least recently opened copies go first. A viewer that has one open keeps reading it. */
  private fun trim(keep: File) {
    var total = 0L
    root.listFiles { f -> f.extension == "pdf" }?.sortedByDescending { it.lastModified() }?.forEach {
      total += it.length()
      if (total > MAX_CACHE_BYTES && it != keep) it.delete()
    }
  }

  fun clear() {
    root.deleteRecursively()
  }

  private companion object {
    /** Raise when converted output changes, so old copies are not reused. */
    const val VERSION = 1
    const val MAX_TEXT_BYTES = 2 shl 20
    const val MAX_XML_BYTES = 20 shl 20
    const val MAX_UNPACKED_BYTES = 100 shl 20
    const val MAX_CACHE_BYTES = 100L shl 20
    const val MAX_PIXELS = 12_000_000.0
    const val PAGE_WIDTH = 595.0
    const val MAX_PAGE_HEIGHT = 14_400.0
    val KEY = Regex("[0-9a-f]{64}")
  }
}

private fun InputStream.readAtMost(limit: Int): ByteArray {
  val out = ByteArrayOutputStream()
  val buffer = ByteArray(64 * 1024)
  while (out.size() < limit) {
    val n = read(buffer, 0, min(buffer.size, limit - out.size()))
    if (n < 0) break
    out.write(buffer, 0, n)
  }
  return out.toByteArray()
}
