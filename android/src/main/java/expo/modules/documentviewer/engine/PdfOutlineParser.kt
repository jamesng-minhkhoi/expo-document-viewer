package expo.modules.documentviewer.engine

import java.io.File

/**
 * Pure Kotlin contingency parser for PDF /Outlines trees (bookmarks/TOC).
 *
 * Spike S1a finding: androidx.pdf:1.0.0-beta01 (PdfDocument / PdfViewerFragment)
 * does not expose any outline/bookmark API, and Android platform PdfRenderer does
 * not expose outlines either. This lightweight reader extracts standard uncompressed
 * /Catalog -> /Outlines -> /First -> /Next trees with zero third-party dependencies.
 *
 * Limitations: encrypted PDFs and PDFs whose catalog/outline objects live inside
 * compressed /ObjStm streams return an empty list (documented in docs/findings.md).
 */
object PdfOutlineParser {
  private val OBJ_HEADER_REGEX = Regex("""(\d+)\s+\d+\s+obj\b(.*?)endobj""", RegexOption.DOT_MATCHES_ALL)
  private val REF_REGEX = Regex("""(\d+)\s+\d+\s+R\b""")
  private val CATALOG_OUTLINES_REGEX = Regex("""/Outlines\s+(\d+)\s+\d+\s+R\b""")
  private val CATALOG_PAGES_REGEX = Regex("""/Pages\s+(\d+)\s+\d+\s+R\b""")
  private val KIDS_ARRAY_REGEX = Regex("""/Kids\s*\[([^\]]*)]""", RegexOption.DOT_MATCHES_ALL)
  private val TYPE_PAGE_REGEX = Regex("""/Type\s*/Page\b(?!s)""")
  private val FIRST_REGEX = Regex("""/First\s+(\d+)\s+\d+\s+R\b""")
  private val NEXT_REGEX = Regex("""/Next\s+(\d+)\s+\d+\s+R\b""")
  private val DEST_ARRAY_REF_REGEX = Regex("""/Dest\s*\[\s*(\d+)\s+\d+\s+R\b""")
  private val DEST_ACTION_REF_REGEX = Regex("""/D\s*\[\s*(\d+)\s+\d+\s+R\b""")
  private val ACTION_REF_REGEX = Regex("""/A\s+(\d+)\s+\d+\s+R\b""")
  private val MAX_OUTLINE_NODES = 1000
  private const val MAX_FILE_BYTES_FOR_OUTLINE = 32L * 1024L * 1024L

  fun parse(file: File): List<OutlineNode> {
    return try {
      if (!file.exists() || !file.isFile || file.length() == 0L || file.length() > MAX_FILE_BYTES_FOR_OUTLINE) {
        return emptyList()
      }
      val raw = file.readBytes().toString(Charsets.ISO_8859_1)
      val objects = HashMap<Int, String>()
      for (match in OBJ_HEADER_REGEX.findAll(raw)) {
        val objNum = match.groupValues[1].toIntOrNull() ?: continue
        objects[objNum] = match.groupValues[2]
      }
      val catalog = objects.values.firstOrNull { it.contains("/Type /Catalog") || it.contains("/Type/Catalog") }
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
            '(', ')', '\\' -> sb.append(esc)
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
    return String(bytes, Charsets.ISO_8859_1)
  }
}
