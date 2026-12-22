import PDFKit

/// Printing a web view drops its links. This puts them back by finding their words in the PDF.
struct PdfLinks {
  /// Our own script, the only one that runs: it reads the words of the page and where each link sits in them.
  static let script = """
  (() => {
    const links = [];
    let text = '';
    const walk = (node, url) => {
      if (node.nodeType === 3) { text += node.data; return; }
      const own = node.nodeName === 'A' && node.href ? node.href : null;
      const start = text.length;
      node.childNodes.forEach((child) => walk(child, own || url));
      if (own && links.length < 1000) links.push({ url: own, start, end: text.length });
    };
    walk(document.body, null);
    return links.length ? { text, links } : null;
  })()
  """

  private struct Link {
    let url: URL
    let words: String
    /// Which appearance of these words this is, counted from the start of the document.
    let index: Int
    let total: Int
    let before: String
    let after: String
  }

  private let links: [Link]

  init?(_ value: Any?) {
    guard let value = value as? [String: Any], let text = value["text"] as? String, let raw = value["links"] as? [[String: Any]] else { return nil }
    let source = text as NSString
    let page = Words(text)
    var places: [String: [Int]] = [:]
    links = raw.compactMap { item in
      guard let address = item["url"] as? String, let url = URL(string: address),
            let start = (item["start"] as? NSNumber)?.intValue, let end = (item["end"] as? NSNumber)?.intValue,
            start >= 0, start < end, end <= source.length else { return nil }
      let words = Words(source.substring(with: NSRange(location: start, length: end - start))).text
      guard words.length > 0 else { return nil }
      let key = words as String
      let all = places[key] ?? page.places(of: key)
      places[key] = all
      guard let index = all.firstIndex(where: { page.origin[$0] >= start && page.origin[$0] < end }) else { return nil }
      return Link(url: url, words: key, index: index, total: all.count, before: page.before(all[index]), after: page.after(all[index] + words.length))
    }
    if links.isEmpty { return nil }
  }

  /// Returns the PDF as it was when no link can be placed.
  func add(to pdf: Data) -> Data {
    guard let document = PDFDocument(data: pdf) else { return pdf }
    let pages = (0..<document.pageCount).compactMap { document.page(at: $0) }
    var starts: [Int] = []
    var joined = ""
    var length = 0
    for page in pages {
      starts.append(length)
      let text = page.string ?? ""
      joined += text
      length += (text as NSString).length
    }
    let printed = Words(joined)
    var places: [String: [Int]] = [:]
    var added = false
    for link in links {
      let all = places[link.words] ?? printed.places(of: link.words)
      places[link.words] = all
      // A different count means the match is a guess. No link is better than a wrong one.
      guard all.count == link.total else { continue }
      let first = all[link.index]
      // Words that repeat ("here") must also have the same neighbour, in case a table was read in another order.
      guard link.total == 1 || printed.before(first) == link.before || printed.after(first + (link.words as NSString).length) == link.after else { continue }
      let from = printed.origin[first]
      let to = printed.origin[first + (link.words as NSString).length - 1] + 1
      for (i, page) in pages.enumerated() {
        let end = i + 1 < starts.count ? starts[i + 1] : length
        let low = max(from, starts[i])
        let high = min(to, end)
        guard low < high, let selection = page.selection(for: NSRange(location: low - starts[i], length: high - low)) else { continue }
        for line in selection.selectionsByLine() {
          let bounds = line.bounds(for: page)
          guard bounds.width > 0, bounds.height > 0 else { continue }
          let annotation = PDFAnnotation(bounds: bounds, forType: .link, withProperties: nil)
          annotation.url = link.url
          let border = PDFBorder()
          border.lineWidth = 0
          annotation.border = border
          page.addAnnotation(annotation)
          added = true
        }
      }
    }
    return added ? document.dataRepresentation() ?? pdf : pdf
  }
}

/// Text without spaces and with ligatures split, so page text and printed text compare equal.
private struct Words {
  let text: NSString
  /// For every UTF-16 unit of `text`, its place in the original.
  let origin: [Int]

  init(_ source: String) {
    var out = ""
    var origin: [Int] = []
    var at = 0
    for character in source {
      let size = character.utf16.count
      if !character.isWhitespace, character != "\u{00ad}", character != "\u{200b}" {
        let plain = String(character).precomposedStringWithCompatibilityMapping
        out += plain
        origin.append(contentsOf: repeatElement(at, count: plain.utf16.count))
      }
      at += size
    }
    text = out as NSString
    self.origin = origin
  }

  func before(_ at: Int) -> String {
    let start = max(0, at - 6)
    return text.substring(with: NSRange(location: start, length: at - start))
  }

  func after(_ at: Int) -> String {
    text.substring(with: NSRange(location: at, length: min(6, text.length - at)))
  }

  func places(of words: String) -> [Int] {
    var found: [Int] = []
    var from = 0
    let size = (words as NSString).length
    while from + size <= text.length {
      let range = text.range(of: words, options: .literal, range: NSRange(location: from, length: text.length - from))
      if range.location == NSNotFound { break }
      found.append(range.location)
      from = range.location + range.length
    }
    return found
  }
}
