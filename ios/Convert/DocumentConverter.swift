import CryptoKit
import Foundation
import ImageIO
import UIKit

/// Turns files PDFKit cannot open into PDFs in the caches folder. The original is only ever read.
/// Word, Excel and text files take a trip through the shared TypeScript readers, which produce HTML.
enum DocumentConverter {
  /// Raise when converted output changes, so old copies are not reused.
  private static let version = 1
  private static let maxTextBytes = 2 << 20
  private static let maxXmlBytes = 20 << 20
  private static let maxUnpackedBytes = 100 << 20
  private static let maxCacheBytes = 100 << 20
  private static let maxPixels = 12_000_000.0
  private static let pageWidth = 595.0
  private static let maxPageHeight = 14_400.0

  static let root = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("expo-document-viewer/converted", isDirectory: true)

  // MARK: - Identify

  static func identify(_ uri: String) throws -> [String: Any] {
    let url = try PdfSignatureSniffer.resolveFileURL(uri)
    let format = try sniff(url)
    let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
    let modified = (attrs[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
    let id = "\(version)|\(url.path)|\(attrs[.size] ?? 0)|\(modified)|\(format)"
    let key = SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined()
    var out: [String: Any] = ["format": format, "key": key]
    for truncated in [false, true] {
      let pdf = pdfURL(key, truncated: truncated)
      if FileManager.default.fileExists(atPath: pdf.path) {
        try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: pdf.path)
        out["pdfUri"] = pdf.absoluteString
        out["truncated"] = truncated
      }
    }
    return out
  }

  private static func sniff(_ url: URL) throws -> String {
    do {
      try PdfSignatureSniffer.validatePdfFile(at: url)
      return "pdf"
    } catch let error as EngineError where error.code == .notAPdf {}
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    let head = handle.readData(ofLength: 8192)
    let bytes = [UInt8](head)
    func has(_ text: String, at: Int = 0) -> Bool {
      let want = Array(text.utf8)
      return bytes.count >= at + want.count && Array(bytes[at..<(at + want.count)]) == want
    }
    if bytes.starts(with: [0xff, 0xd8, 0xff]) || bytes.starts(with: [0x89, 0x50, 0x4e, 0x47]) || (has("RIFF") && has("WEBP", at: 8)) { return "image" }
    if has("ftyp", at: 4), ["heic", "heix", "heim", "heis", "hevc", "mif1", "msf1"].contains(where: { has($0, at: 8) }) { return "image" }
    if has("GIF8") { return "gif" }
    if has("{\\rtf") { return "rtf" }
    if bytes.starts(with: [0x50, 0x4b, 0x03, 0x04]) {
      let names = try ZipArchive(url: url).entries.map(\.name)
      if names.contains(where: { $0.hasPrefix("word/") && $0.hasSuffix(".xml") }) { return "docx" }
      if names.contains(where: { $0.hasPrefix("xl/worksheets/") && $0.hasSuffix(".xml") }) { return "xlsx" }
    } else if isText(bytes) {
      let ext = url.pathExtension.lowercased()
      // Text named .pdf is a broken PDF, not a text file.
      if ext == "pdf" { throw EngineError(.notAPdf, "File does not contain a PDF header signature") }
      return ext == "csv" || ext == "tsv" ? "csv" : "text"
    }
    throw EngineError(.unsupportedFormat, "This file type cannot be shown")
  }

  private static func isText(_ bytes: [UInt8]) -> Bool {
    if bytes.starts(with: [0xff, 0xfe]) || bytes.starts(with: [0xfe, 0xff]) { return true }
    return !bytes.contains { $0 < 32 && ![9, 10, 12, 13, 27].contains($0) }
  }

  // MARK: - Text and Office parts

  static func readText(_ uri: String, format: String) throws -> [String: Any] {
    let url = try PdfSignatureSniffer.resolveFileURL(uri)
    if format == "rtf" {
      let data = try Data(contentsOf: url, options: .mappedIfSafe)
      guard data.count <= maxXmlBytes else { throw tooLarge }
      return ["text": String(data: data, encoding: .isoLatin1) ?? "", "truncated": false]
    }
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    var data = handle.readData(ofLength: maxTextBytes + 1)
    let truncated = data.count > maxTextBytes
    // Cut at a line end, so no character is split.
    if truncated, let line = data.lastIndex(of: 0x0a) { data = data.prefix(upTo: line) }
    let text: String
    if data.starts(with: [0xff, 0xfe]) || data.starts(with: [0xfe, 0xff]) {
      text = String(data: data.count % 2 == 0 ? data : data.dropLast(), encoding: .utf16) ?? ""
    } else {
      if data.starts(with: [0xef, 0xbb, 0xbf]) { data = data.dropFirst(3) }
      text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .windowsCP1252) ?? String(decoding: data, as: UTF8.self)
    }
    return ["text": truncated ? text + "\n…" : text, "truncated": truncated]
  }

  static func unpack(_ uri: String, key: String) throws -> [String: String] {
    let zip = try ZipArchive(url: try PdfSignatureSniffer.resolveFileURL(uri))
    let work = try workFolder(key)
    var files: [String: String] = [:]
    var xml = 0
    var total = 0
    for entry in zip.entries {
      let name = entry.name
      total += entry.size
      guard total <= maxUnpackedBytes else { throw tooLarge }
      if isPart(name) {
        xml += entry.size
        guard xml <= maxXmlBytes else { throw tooLarge }
        let data = try zip.read(entry)
        files[name] = String(data: data, encoding: data.starts(with: [0xff, 0xfe]) || data.starts(with: [0xfe, 0xff]) ? .utf16 : .utf8) ?? ""
      } else if isMedia(name) {
        let target = work.appendingPathComponent(name)
        try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        try zip.read(entry).write(to: target)
      }
    }
    return files
  }

  private static func isPart(_ name: String) -> Bool {
    guard name.hasSuffix(".xml") || name.hasSuffix(".rels") else { return false }
    return !["docProps/", "customXml/", "/theme/", "/glossary/", "/drawings/", "/charts/", "/header", "/footer", "/webSettings", "/calcChain"].contains { name.contains($0) }
  }

  private static func isMedia(_ name: String) -> Bool {
    name.hasPrefix("word/media/") && !name.contains("..") && !name.contains("\\")
      && ["png", "jpg", "jpeg", "gif", "bmp", "webp"].contains((name as NSString).pathExtension.lowercased())
  }

  private static let tooLarge = EngineError(.unsupportedFormat, "This file is too large to convert on the phone")

  // MARK: - Pictures

  static func imageToPdf(_ uri: String, key: String) throws -> String {
    let url = try PdfSignatureSniffer.resolveFileURL(uri)
    let unreadable = EngineError(.corrupt, "Picture could not be read")
    guard let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
          let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let w = (props[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue,
          let h = (props[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue, w > 0, h > 0
    else { throw unreadable }
    let shrink = min(1, (maxPixels / (w * h)).squareRoot())
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: Int((max(w, h) * shrink).rounded()),
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw unreadable }
    let size = CGSize(width: image.width, height: image.height)
    let rendererFormat = UIGraphicsImageRendererFormat()
    rendererFormat.scale = 1
    rendererFormat.opaque = true
    rendererFormat.preferredRange = .standard
    let jpeg = UIGraphicsImageRenderer(size: size, format: rendererFormat).jpegData(withCompressionQuality: 0.95) { context in
      UIColor.white.setFill()
      context.fill(CGRect(origin: .zero, size: size))
      UIImage(cgImage: image).draw(in: CGRect(origin: .zero, size: size))
    }
    let scale = min(pageWidth / size.width, maxPageHeight / size.height)
    let pdf = jpegPdf(jpeg, width: image.width, height: image.height, pageWidth: size.width * scale, pageHeight: size.height * scale)
    return try store(pdf, key: key, truncated: false)
  }

  /// A one-page PDF that holds the JPEG as it is, so the picture is not compressed a second time.
  private static func jpegPdf(_ jpeg: Data, width: Int, height: Int, pageWidth: Double, pageHeight: Double) -> Data {
    let w = String(format: "%.2f", locale: Locale(identifier: "en_US_POSIX"), pageWidth)
    let h = String(format: "%.2f", locale: Locale(identifier: "en_US_POSIX"), pageHeight)
    let draw = "q \(w) 0 0 \(h) 0 0 cm /I Do Q"
    var out = Data("%PDF-1.4\n".utf8)
    var offsets: [Int] = []
    func object(_ head: String, _ stream: Data? = nil) {
      offsets.append(out.count)
      out.append(Data("\(offsets.count) 0 obj\n\(head)\n".utf8))
      if let stream = stream {
        out.append(Data("stream\n".utf8))
        out.append(stream)
        out.append(Data("\nendstream\n".utf8))
      }
      out.append(Data("endobj\n".utf8))
    }
    object("<</Type/Catalog/Pages 2 0 R>>")
    object("<</Type/Pages/Kids[3 0 R]/Count 1>>")
    object("<</Type/Page/Parent 2 0 R/MediaBox[0 0 \(w) \(h)]/Resources<</XObject<</I 5 0 R>>>>/Contents 4 0 R>>")
    object("<</Length \(draw.utf8.count)>>", Data(draw.utf8))
    object("<</Type/XObject/Subtype/Image/Width \(width)/Height \(height)/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length \(jpeg.count)>>", jpeg)
    let xref = out.count
    out.append(Data("xref\n0 6\n0000000000 65535 f \n".utf8))
    for offset in offsets { out.append(Data(String(format: "%010d 00000 n \n", offset).utf8)) }
    out.append(Data("trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n\(xref)\n%%EOF\n".utf8))
    return out
  }

  // MARK: - Files

  static func workFolder(_ key: String) throws -> URL {
    guard key.count == 64, key.allSatisfy(\.isHexDigit) else { throw EngineError(.internalError, "Invalid conversion key") }
    let url = root.appendingPathComponent("work-\(key)", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
  }

  static func removeWorkFolder(_ key: String) {
    if let url = try? workFolder(key) { try? FileManager.default.removeItem(at: url) }
  }

  private static func pdfURL(_ key: String, truncated: Bool) -> URL {
    root.appendingPathComponent(key + (truncated ? ".part" : "") + ".pdf")
  }

  static func store(_ pdf: Data, key: String, truncated: Bool) throws -> String {
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let url = pdfURL(key, truncated: truncated)
    try pdf.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    trim(keeping: url.lastPathComponent)
    return url.absoluteString
  }

  /// Least recently opened copies go first. A viewer that has one open keeps reading it.
  private static func trim(keeping name: String) {
    let keys: Set<URLResourceKey> = [.contentModificationDateKey, .fileSizeKey]
    let files = ((try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: Array(keys))) ?? [])
      .filter { $0.pathExtension == "pdf" }
      .compactMap { url in (try? url.resourceValues(forKeys: keys)).map { (url, $0.contentModificationDate ?? .distantPast, $0.fileSize ?? 0) } }
      .sorted { $0.1 > $1.1 }
    var total = 0
    for (url, _, size) in files {
      total += size
      if total > maxCacheBytes, url.lastPathComponent != name { try? FileManager.default.removeItem(at: url) }
    }
  }

  static func clear() throws {
    if FileManager.default.fileExists(atPath: root.path) { try FileManager.default.removeItem(at: root) }
  }
}
