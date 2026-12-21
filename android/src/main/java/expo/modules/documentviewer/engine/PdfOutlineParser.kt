package expo.modules.documentviewer.engine

import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.Inflater

/**
 * Pure Kotlin contingency parser for PDF /Outlines trees (bookmarks/TOC).
 *
 * Spike S1a finding: androidx.pdf:1.0.0-beta01 (PdfDocument / PdfView / PdfViewerFragment)
 * does not expose any outline/bookmark API, and Android platform PdfRenderer does
 * not expose outlines either. This lightweight reader extracts /Catalog -> /Outlines
 * -> /First -> /Next trees with zero third-party dependencies.
 *
 * Supports:
 * - Classic uncompressed PDFs (xref table + indirect objects)
 * - PDF 1.5+ cross-reference streams (/Type /XRef, FlateDecode, optional PNG predictors, /Prev chains)
 * - PDF 1.5+ compressed object streams (/Type /ObjStm, FlateDecode via java.util.zip.Inflater)
 *
 * Known limitations:
 * - Encrypted PDFs (/Encrypt present) return emptyList().
 * - Non-FlateDecode stream filters (e.g. LZWDecode, ASCII85Decode) are skipped.
 * - Named destinations (/Dest (name) via /Names /Dests tree) are not resolved (default page 0).
 */
object PdfOutlineParser {
  private val OBJ_HEADER_REGEX = Regex("""(\d+)\s+(\d+)\s+obj\b""")
  private val REF_REGEX = Regex("""(\d+)\s+\d+\s+R\b""")
  private val CATALOG_OUTLINES_REGEX = Regex("""/Outlines\s+(\d+)\s+\d+\s+R\b""")
  private val CATALOG_PAGES_REGEX = Regex("""/Pages\s+(\d+)\s+\d+\s+R\b""")
  private val ROOT_REF_REGEX = Regex("""/Root\s+(\d+)\s+\d+\s+R\b""")
  private val TYPE_CATALOG_REGEX = Regex("""/Type\s*/Catalog\b""")
  private val TYPE_OBJSTM_REGEX = Regex("""/Type\s*/ObjStm\b""")
  private val TYPE_XREF_REGEX = Regex("""/Type\s*/XRef\b""")
  private val KIDS_ARRAY_REGEX = Regex("""/Kids\s*\[([^\]]*)]""", RegexOption.DOT_MATCHES_ALL)
  private val TYPE_PAGE_REGEX = Regex("""/Type\s*/Page\b(?!s)""")
  private val FIRST_REGEX = Regex("""/First\s+(\d+)\s+\d+\s+R\b""")
  private val NEXT_REGEX = Regex("""/Next\s+(\d+)\s+\d+\s+R\b""")
  private val DEST_ARRAY_REF_REGEX = Regex("""/Dest\s*\[\s*(\d+)\s+\d+\s+R\b""")
  private val DEST_ACTION_REF_REGEX = Regex("""/D\s*\[\s*(\d+)\s+\d+\s+R\b""")
  private val ACTION_REF_REGEX = Regex("""/A\s+(\d+)\s+\d+\s+R\b""")
  private val ENCRYPT_REGEX = Regex("""/Encrypt\b""")
  private val INT_N_REGEX = Regex("""/N\s+(\d+)\b""")
  private val INT_FIRST_REGEX = Regex("""/First\s+(\d+)\b""")
  private val INT_LENGTH_DIRECT_REGEX = Regex("""/Length\s+(\d+)\b(?!\s+\d+\s+R\b)""")
  private val INT_LENGTH_REF_REGEX = Regex("""/Length\s+(\d+)\s+\d+\s+R\b""")
  private val INT_PREV_REGEX = Regex("""/Prev\s+(\d+)\b""")
  private val INT_SIZE_REGEX = Regex("""/Size\s+(\d+)\b""")
  private val W_ARRAY_REGEX = Regex("""/W\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s*]""")
  private val INDEX_ARRAY_REGEX = Regex("""/Index\s*\[([^\]]*)]""", RegexOption.DOT_MATCHES_ALL)
  private val PREDICTOR_REGEX = Regex("""/Predictor\s+(\d+)\b""")
  private val COLUMNS_REGEX = Regex("""/Columns\s+(\d+)\b""")
  private val STARTXREF_REGEX = Regex("""startxref\s+(\d+)""")

  private const val MAX_OUTLINE_NODES = 1000
  private const val MAX_FILE_BYTES_FOR_OUTLINE = 32L * 1024L * 1024L
  private const val MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024
  private const val MAX_XREF_CHAIN = 32

  private data class StreamInfo(
    val dict: String,
    val streamStart: Int,
    val streamEnd: Int,
    val objNum: Int,
  )

  fun parse(file: File): List<OutlineNode> {
    return try {
      if (!file.exists() || !file.isFile || file.length() == 0L || file.length() > MAX_FILE_BYTES_FOR_OUTLINE) {
        return emptyList()
      }
      parseBytes(file.readBytes())
    } catch (_: Throwable) {
      emptyList()
    }
  }

  internal fun parseBytes(data: ByteArray): List<OutlineNode> {
    return try {
      if (data.isEmpty() || data.size.toLong() > MAX_FILE_BYTES_FOR_OUTLINE) {
        return emptyList()
      }
      val raw = String(data, Charsets.ISO_8859_1)

      // Bail out cleanly on encrypted PDFs (trailer or xref dict contains /Encrypt).
      if (hasEncryptEntry(raw)) {
        return emptyList()
      }

      val objects = HashMap<Int, String>()
      val streams = ArrayList<StreamInfo>()
      val objOffsets = HashMap<Int, Int>()

      // Pass 1: collect all uncompressed indirect objects and stream headers.
      scanIndirectObjects(data, raw, objects, streams, objOffsets)

      // Pass 2: follow /XRef stream chain (if present) to find /Root and active compressed objects.
      var rootObjNum: Int? = findTrailerRoot(raw)
      val activeCompressedObjStms = HashSet<Int>()
      val xrefResult = parseXRefChain(data, raw, objects)
      if (xrefResult.encrypted) return emptyList()
      if (xrefResult.rootObjNum != null) rootObjNum = xrefResult.rootObjNum
      activeCompressedObjStms.addAll(xrefResult.referencedObjStms)

      // Pass 3: decompress /ObjStm streams and merge their contained objects.
      // Prioritize streams explicitly referenced by xref, then any remaining /ObjStm found by scan.
      val processedObjStms = HashSet<Int>()
      val streamsByObjNum = streams.associateBy { it.objNum }
      for (stmObjNum in activeCompressedObjStms) {
        val info = streamsByObjNum[stmObjNum] ?: continue
        if (processedObjStms.add(info.objNum)) {
          unpackObjStm(data, info, objects)
        }
      }
      for (info in streams) {
        if (TYPE_OBJSTM_REGEX.containsMatchIn(info.dict) && processedObjStms.add(info.objNum)) {
          unpackObjStm(data, info, objects)
        }
      }

      val catalog = (rootObjNum?.let { objects[it] })
        ?: objects.values.firstOrNull { TYPE_CATALOG_REGEX.containsMatchIn(it) }
        ?: return emptyList()

      val outlinesObjNum = CATALOG_OUTLINES_REGEX.find(catalog)?.groupValues?.get(1)?.toIntOrNull()
        ?: return emptyList()
      val outlinesObj = objects[outlinesObjNum] ?: return emptyList()
      val firstItemNum = FIRST_REGEX.find(outlinesObj)?.groupValues?.get(1)?.toIntOrNull()
        ?: return emptyList()

      val pageIndexMap = buildPageIndexMap(catalog, objects)
      val visited = HashSet<Int>()
      parseSiblings(firstItemNum, objects, pageIndexMap, visited, depth = 0)
    } catch (_: Throwable) {
      emptyList()
    }
  }

  private fun hasEncryptEntry(raw: String): Boolean {
    // Check classic trailer sections near end of file.
    val trailerIdx = raw.lastIndexOf("trailer")
    if (trailerIdx >= 0) {
      val tail = raw.substring(trailerIdx, minOf(raw.length, trailerIdx + 4096))
      if (ENCRYPT_REGEX.containsMatchIn(tail)) return true
    }
    return false
  }

  private fun findTrailerRoot(raw: String): Int? {
    val trailerIdx = raw.lastIndexOf("trailer")
    if (trailerIdx < 0) return null
    val tail = raw.substring(trailerIdx, minOf(raw.length, trailerIdx + 4096))
    return ROOT_REF_REGEX.find(tail)?.groupValues?.get(1)?.toIntOrNull()
  }

  private fun scanIndirectObjects(
    data: ByteArray,
    raw: String,
    objects: MutableMap<Int, String>,
    streams: MutableList<StreamInfo>,
    objOffsets: MutableMap<Int, Int>,
  ) {
    var searchPos = 0
    while (searchPos < raw.length) {
      val match = OBJ_HEADER_REGEX.find(raw, searchPos) ?: break
      // Ensure token starts at line/whitespace boundary (not inside a number like 123 0 obj).
      if (match.range.first > 0) {
        val prev = raw[match.range.first - 1]
        if (!prev.isWhitespace() && prev != '\r' && prev != '\n') {
          searchPos = match.range.last + 1
          continue
        }
      }
      val objNum = match.groupValues[1].toIntOrNull()
      if (objNum == null) {
        searchPos = match.range.last + 1
        continue
      }
      val bodyStart = match.range.last + 1
      val parsed = parseObjectAt(data, raw, objNum, bodyStart)
      if (parsed == null) {
        searchPos = bodyStart
        continue
      }
      objOffsets[objNum] = match.range.first
      objects[objNum] = parsed.bodyText
      if (parsed.streamInfo != null) {
        streams.add(parsed.streamInfo)
      }
      searchPos = parsed.nextSearchPos
    }
  }

  private data class ParsedObj(
    val bodyText: String,
    val streamInfo: StreamInfo?,
    val nextSearchPos: Int,
  )

  private fun parseObjectAt(data: ByteArray, raw: String, objNum: Int, bodyStart: Int): ParsedObj? {
    val endObjIdx = raw.indexOf("endobj", bodyStart)
    val streamIdx = raw.indexOf("stream", bodyStart)

    val hasStream = streamIdx >= 0 && (endObjIdx < 0 || streamIdx < endObjIdx) && isStreamKeyword(raw, streamIdx)
    if (!hasStream) {
      if (endObjIdx < 0) return null
      val body = raw.substring(bodyStart, endObjIdx)
      return ParsedObj(body, null, endObjIdx + 6)
    }

    val dictText = raw.substring(bodyStart, streamIdx)
    val streamDataStart = skipStreamNewline(data, streamIdx + 6)

    // Use direct /Length if available so embedded "endstream" bytes inside compressed streams don't truncate.
    val directLen = INT_LENGTH_DIRECT_REGEX.find(dictText)?.groupValues?.get(1)?.toIntOrNull()
    val streamDataEnd = if (directLen != null && directLen >= 0 && streamDataStart + directLen <= data.size) {
      streamDataStart + directLen
    } else {
      val endStreamPos = indexOfBytes(data, ENDSTREAM_BYTES, streamDataStart)
      if (endStreamPos < 0) return null
      trimTrailingEol(data, streamDataStart, endStreamPos)
    }

    val afterEndStream = indexOfBytes(data, ENDSTREAM_BYTES, streamDataEnd)
    val afterPos = if (afterEndStream >= 0) afterEndStream + ENDSTREAM_BYTES.size else streamDataEnd
    val actualEndObj = raw.indexOf("endobj", afterPos)
    val nextPos = if (actualEndObj >= 0) actualEndObj + 6 else afterPos

    return ParsedObj(
      bodyText = dictText,
      streamInfo = StreamInfo(dictText, streamDataStart, streamDataEnd, objNum),
      nextSearchPos = nextPos,
    )
  }

  private fun isStreamKeyword(raw: String, idx: Int): Boolean {
    if (idx > 0) {
      val before = raw[idx - 1]
      if (before.isLetterOrDigit() || before == '_') return false
    }
    val afterIdx = idx + 6
    if (afterIdx >= raw.length) return false
    val after = raw[afterIdx]
    return after == '\n' || after == '\r'
  }

  private fun skipStreamNewline(data: ByteArray, pos: Int): Int {
    var i = pos
    if (i < data.size && data[i] == '\r'.code.toByte()) {
      i++
      if (i < data.size && data[i] == '\n'.code.toByte()) i++
    } else if (i < data.size && data[i] == '\n'.code.toByte()) {
      i++
    }
    return i
  }

  private fun trimTrailingEol(data: ByteArray, start: Int, end: Int): Int {
    var e = end
    if (e > start && data[e - 1] == '\n'.code.toByte()) e--
    if (e > start && data[e - 1] == '\r'.code.toByte()) e--
    return e
  }

  private data class XRefChainResult(
    val rootObjNum: Int?,
    val referencedObjStms: Set<Int>,
    val encrypted: Boolean,
  )

  private fun parseXRefChain(
    data: ByteArray,
    raw: String,
    objects: Map<Int, String>,
  ): XRefChainResult {
    val startXrefMatch = STARTXREF_REGEX.findAll(raw).lastOrNull()
      ?: return XRefChainResult(null, emptySet(), false)
    var offset = startXrefMatch.groupValues[1].toIntOrNull()
      ?: return XRefChainResult(null, emptySet(), false)

    var rootObjNum: Int? = null
    val objStms = HashSet<Int>()
    val seenOffsets = HashSet<Int>()
    var steps = 0

    while (offset >= 0 && offset < data.size && steps < MAX_XREF_CHAIN) {
      if (!seenOffsets.add(offset)) break
      steps++

      // Classic xref table starts with "xref" keyword.
      if (raw.startsWith("xref", offset)) break

      val hdrMatch = OBJ_HEADER_REGEX.find(raw, offset) ?: break
      if (hdrMatch.range.first > offset + 16) break
      val objNum = hdrMatch.groupValues[1].toIntOrNull() ?: break
      val parsed = parseObjectAt(data, raw, objNum, hdrMatch.range.last + 1) ?: break
      val info = parsed.streamInfo ?: break
      if (!TYPE_XREF_REGEX.containsMatchIn(info.dict)) break

      if (ENCRYPT_REGEX.containsMatchIn(info.dict)) {
        return XRefChainResult(null, emptySet(), true)
      }
      if (rootObjNum == null) {
        rootObjNum = ROOT_REF_REGEX.find(info.dict)?.groupValues?.get(1)?.toIntOrNull()
      }

      val decompressed = decodeStream(data, info, objects)
      if (decompressed != null) {
        collectObjStmsFromXRef(info.dict, decompressed, objStms)
      }

      val prev = INT_PREV_REGEX.find(info.dict)?.groupValues?.get(1)?.toIntOrNull() ?: break
      offset = prev
    }

    return XRefChainResult(rootObjNum, objStms, false)
  }

  private fun collectObjStmsFromXRef(dict: String, decoded: ByteArray, out: MutableSet<Int>) {
    val wMatch = W_ARRAY_REGEX.find(dict) ?: return
    val w0 = wMatch.groupValues[1].toIntOrNull() ?: return
    val w1 = wMatch.groupValues[2].toIntOrNull() ?: return
    val w2 = wMatch.groupValues[3].toIntOrNull() ?: return
    val rowLen = w0 + w1 + w2
    if (rowLen <= 0 || rowLen > 32) return

    val size = INT_SIZE_REGEX.find(dict)?.groupValues?.get(1)?.toIntOrNull() ?: (decoded.size / rowLen)
    val indexRanges = ArrayList<Int>()
    val idxMatch = INDEX_ARRAY_REGEX.find(dict)
    if (idxMatch != null) {
      for (n in Regex("""\d+""").findAll(idxMatch.groupValues[1])) {
        n.value.toIntOrNull()?.let { indexRanges.add(it) }
      }
    } else {
      indexRanges.add(0)
      indexRanges.add(size)
    }

    var pos = 0
    var i = 0
    while (i + 1 < indexRanges.size) {
      val count = indexRanges[i + 1]
      for (j in 0 until count) {
        if (pos + rowLen > decoded.size) return
        val type = if (w0 == 0) 1 else readUIntBE(decoded, pos, w0)
        val field2 = if (w1 == 0) 0 else readUIntBE(decoded, pos + w0, w1)
        if (type == 2 && field2 > 0) {
          out.add(field2)
        }
        pos += rowLen
      }
      i += 2
    }
  }

  private fun readUIntBE(buf: ByteArray, offset: Int, width: Int): Int {
    var acc = 0
    for (k in 0 until width) {
      acc = (acc shl 8) or (buf[offset + k].toInt() and 0xFF)
    }
    return acc
  }

  private fun unpackObjStm(data: ByteArray, info: StreamInfo, objects: MutableMap<Int, String>) {
    val n = INT_N_REGEX.find(info.dict)?.groupValues?.get(1)?.toIntOrNull() ?: return
    val first = INT_FIRST_REGEX.find(info.dict)?.groupValues?.get(1)?.toIntOrNull() ?: return
    if (n <= 0 || n > 100_000 || first < 0) return

    val decoded = decodeStream(data, info, objects) ?: return
    if (first > decoded.size) return

    val header = String(decoded, 0, first, Charsets.ISO_8859_1)
    val tokens = header.trim().split(Regex("""\s+""")).filter { it.isNotEmpty() }
    if (tokens.size < n * 2) return

    val pairs = ArrayList<Pair<Int, Int>>(n)
    for (i in 0 until n) {
      val objNum = tokens[i * 2].toIntOrNull() ?: return
      val relOffset = tokens[i * 2 + 1].toIntOrNull() ?: return
      pairs.add(objNum to relOffset)
    }

    for (i in 0 until n) {
      val (objNum, relStart) = pairs[i]
      val absStart = first + relStart
      val absEnd = if (i + 1 < n) first + pairs[i + 1].second else decoded.size
      if (absStart < 0 || absEnd > decoded.size || absStart >= absEnd) continue
      // Only fill if not already defined by a newer top-level object (or overwrite cautiously).
      if (!objects.containsKey(objNum)) {
        objects[objNum] = String(decoded, absStart, absEnd - absStart, Charsets.ISO_8859_1)
      }
    }
  }

  private fun decodeStream(data: ByteArray, info: StreamInfo, objects: Map<Int, String>): ByteArray? {
    val end = resolveStreamEnd(data, info, objects)
    if (end < info.streamStart || end > data.size) return null
    val slice = data.copyOfRange(info.streamStart, end)

    val decompressed = if (isFlateDecode(info.dict)) {
      inflateBytes(slice) ?: return null
    } else if (info.dict.contains("/Filter")) {
      return null // Unsupported filter
    } else {
      slice
    }

    val predictor = PREDICTOR_REGEX.find(info.dict)?.groupValues?.get(1)?.toIntOrNull() ?: 1
    if (predictor >= 10) {
      val cols = COLUMNS_REGEX.find(info.dict)?.groupValues?.get(1)?.toIntOrNull() ?: return null
      return unfilterPngPredictor(decompressed, cols)
    }
    return decompressed
  }

  private fun resolveStreamEnd(data: ByteArray, info: StreamInfo, objects: Map<Int, String>): Int {
    val directLen = INT_LENGTH_DIRECT_REGEX.find(info.dict)?.groupValues?.get(1)?.toIntOrNull()
    if (directLen != null && directLen >= 0 && info.streamStart + directLen <= data.size) {
      return info.streamStart + directLen
    }
    val lenRef = INT_LENGTH_REF_REGEX.find(info.dict)?.groupValues?.get(1)?.toIntOrNull()
    if (lenRef != null) {
      val refLen = objects[lenRef]?.trim()?.toIntOrNull()
      if (refLen != null && refLen >= 0 && info.streamStart + refLen <= data.size) {
        return info.streamStart + refLen
      }
    }
    return info.streamEnd
  }

  private fun isFlateDecode(dict: String): Boolean {
    return dict.contains("/FlateDecode") || dict.contains("/Fl")
  }

  private fun inflateBytes(input: ByteArray): ByteArray? {
    val inflater = Inflater(false)
    return try {
      inflater.setInput(input)
      val out = ByteArrayOutputStream(minOf(input.size * 3, 65536))
      val buffer = ByteArray(8192)
      while (!inflater.finished()) {
        val count = inflater.inflate(buffer)
        if (count == 0) {
          if (inflater.needsInput() || inflater.needsDictionary()) break
        }
        out.write(buffer, 0, count)
        if (out.size() > MAX_DECOMPRESSED_BYTES) return null
      }
      out.toByteArray()
    } catch (_: Throwable) {
      null
    } finally {
      inflater.end()
    }
  }

  /**
   * Decodes PNG-predictor rows (PDF Predictor 10–15) used heavily by pikepdf/qpdf/Acrobat
   * inside /Type /XRef streams.
   */
  private fun unfilterPngPredictor(data: ByteArray, columns: Int): ByteArray? {
    if (columns <= 0) return null
    val rowStride = columns + 1
    if (data.size < rowStride) return data
    val numRows = data.size / rowStride
    val out = ByteArray(numRows * columns)
    val prev = ByteArray(columns)

    for (r in 0 until numRows) {
      val filter = data[r * rowStride].toInt() and 0xFF
      val srcOff = r * rowStride + 1
      val dstOff = r * columns
      for (c in 0 until columns) {
        val raw = data[srcOff + c].toInt() and 0xFF
        val left = if (c > 0) out[dstOff + c - 1].toInt() and 0xFF else 0
        val up = prev[c].toInt() and 0xFF
        val upLeft = if (c > 0) prev[c - 1].toInt() and 0xFF else 0
        val value = when (filter) {
          0 -> raw
          1 -> (raw + left) and 0xFF
          2 -> (raw + up) and 0xFF
          3 -> (raw + ((left + up) ushr 1)) and 0xFF
          4 -> (raw + paeth(left, up, upLeft)) and 0xFF
          else -> raw
        }
        out[dstOff + c] = value.toByte()
      }
      System.arraycopy(out, dstOff, prev, 0, columns)
    }
    return out
  }

  private fun paeth(a: Int, b: Int, c: Int): Int {
    val p = a + b - c
    val pa = kotlin.math.abs(p - a)
    val pb = kotlin.math.abs(p - b)
    val pc = kotlin.math.abs(p - c)
    return when {
      pa <= pb && pa <= pc -> a
      pb <= pc -> b
      else -> c
    }
  }

  private fun indexOfBytes(haystack: ByteArray, needle: ByteArray, fromIndex: Int): Int {
    val max = haystack.size - needle.size
    var i = fromIndex
    while (i <= max) {
      var matched = true
      for (j in needle.indices) {
        if (haystack[i + j] != needle[j]) {
          matched = false
          break
        }
      }
      if (matched) return i
      i++
    }
    return -1
  }

  private val ENDSTREAM_BYTES = "endstream".toByteArray(Charsets.ISO_8859_1)

  private fun buildPageIndexMap(catalog: String, objects: Map<Int, String>): Map<Int, Int> {
    val pagesRootNum = CATALOG_PAGES_REGEX.find(catalog)?.groupValues?.get(1)?.toIntOrNull()
      ?: return emptyMap()
    val ordered = ArrayList<Int>()
    val visited = HashSet<Int>()
    collectPageRefs(pagesRootNum, objects, ordered, visited)
    return ordered.withIndex().associate { (idx, objNum) -> objNum to idx }
  }

  private fun collectPageRefs(
    objNum: Int,
    objects: Map<Int, String>,
    out: MutableList<Int>,
    visited: MutableSet<Int>,
  ) {
    if (!visited.add(objNum)) return
    val body = objects[objNum] ?: return
    val kidsMatch = KIDS_ARRAY_REGEX.find(body)
    if (kidsMatch != null) {
      for (ref in REF_REGEX.findAll(kidsMatch.groupValues[1])) {
        val childNum = ref.groupValues[1].toIntOrNull() ?: continue
        collectPageRefs(childNum, objects, out, visited)
      }
    } else if (TYPE_PAGE_REGEX.containsMatchIn(body)) {
      out.add(objNum)
    }
  }

  private fun parseSiblings(
    startObjNum: Int,
    objects: Map<Int, String>,
    pageIndexMap: Map<Int, Int>,
    visited: MutableSet<Int>,
    depth: Int,
  ): List<OutlineNode> {
    if (depth > 32) return emptyList()
    val nodes = ArrayList<OutlineNode>()
    var current: Int? = startObjNum
    while (current != null && visited.size < MAX_OUTLINE_NODES) {
      if (!visited.add(current)) break
      val body = objects[current] ?: break
      val title = extractPdfString(body, "/Title") ?: ""
      val page = extractDestPage(body, objects, pageIndexMap) ?: 0
      val firstChild = FIRST_REGEX.find(body)?.groupValues?.get(1)?.toIntOrNull()
      val children = if (firstChild != null) {
        parseSiblings(firstChild, objects, pageIndexMap, visited, depth + 1)
      } else {
        emptyList()
      }
      nodes.add(OutlineNode(title = title, page = page, children = children))
      current = NEXT_REGEX.find(body)?.groupValues?.get(1)?.toIntOrNull()
    }
    return nodes
  }

  private fun extractDestPage(
    body: String,
    objects: Map<Int, String>,
    pageIndexMap: Map<Int, Int>,
  ): Int? {
    DEST_ARRAY_REF_REGEX.find(body)?.groupValues?.get(1)?.toIntOrNull()?.let { ref ->
      return pageIndexMap[ref]
    }
    DEST_ACTION_REF_REGEX.find(body)?.groupValues?.get(1)?.toIntOrNull()?.let { ref ->
      return pageIndexMap[ref]
    }
    ACTION_REF_REGEX.find(body)?.groupValues?.get(1)?.toIntOrNull()?.let { actionObjNum ->
      val actionBody = objects[actionObjNum] ?: return null
      DEST_ACTION_REF_REGEX.find(actionBody)?.groupValues?.get(1)?.toIntOrNull()?.let { ref ->
        return pageIndexMap[ref]
      }
    }
    return null
  }

  private fun extractPdfString(body: String, key: String): String? {
    val keyIdx = body.indexOf(key)
    if (keyIdx < 0) return null
    var i = keyIdx + key.length
    while (i < body.length && body[i].isWhitespace()) i++
    if (i >= body.length) return null

    if (body[i] == '(') {
      i++
      val sb = StringBuilder()
      var depth = 1
      while (i < body.length && depth > 0) {
        val ch = body[i++]
        if (ch == '\\' && i < body.length) {
          val esc = body[i++]
          when (esc) {
            'n' -> sb.append('\n')
            'r' -> sb.append('\r')
            't' -> sb.append('\t')
            'b' -> sb.append('\b')
            'f' -> sb.append('\u000C')
            '(', ')', '\\' -> sb.append(esc)
            '\r' -> if (i < body.length && body[i] == '\n') i++
            '\n' -> Unit
            in '0'..'7' -> {
              var oct = esc.toString()
              repeat(2) {
                if (i < body.length && body[i] in '0'..'7') oct += body[i++]
              }
              sb.append((oct.toInt(8) and 0xFF).toChar())
            }
            else -> sb.append(esc)
          }
        } else if (ch == '(') {
          depth++
          sb.append(ch)
        } else if (ch == ')') {
          depth--
          if (depth > 0) sb.append(ch)
        } else {
          sb.append(ch)
        }
      }
      return decodePdfTextBytes(sb.toString().toByteArray(Charsets.ISO_8859_1))
    }

    if (body[i] == '<' && (i + 1 >= body.length || body[i + 1] != '<')) {
      val end = body.indexOf('>', i + 1)
      if (end < 0) return null
      val hex = body.substring(i + 1, end).filter { !it.isWhitespace() }
      val padded = if (hex.length % 2 == 1) hex + "0" else hex
      val bytes = ByteArray(padded.length / 2) { idx ->
        padded.substring(idx * 2, idx * 2 + 2).toInt(16).toByte()
      }
      return decodePdfTextBytes(bytes)
    }

    return null
  }

  private fun decodePdfTextBytes(bytes: ByteArray): String {
    if (bytes.size >= 2 && bytes[0] == 0xFE.toByte() && bytes[1] == 0xFF.toByte()) {
      return String(bytes, 2, bytes.size - 2, Charsets.UTF_16BE)
    }
    if (bytes.size >= 3 && bytes[0] == 0xEF.toByte() && bytes[1] == 0xBB.toByte() && bytes[2] == 0xBF.toByte()) {
      return String(bytes, 3, bytes.size - 3, Charsets.UTF_8)
    }
    return String(bytes, Charsets.ISO_8859_1)
  }
}
