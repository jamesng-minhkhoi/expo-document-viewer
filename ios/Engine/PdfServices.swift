import Foundation
import PDFKit
import UIKit
import os.signpost

// Pure Swift/PDFKit services (no Expo or React Native imports).

public enum PdfOutlineHelper {
  public static func extractOutline(from document: PDFDocument) -> [OutlineNode] {
    guard let root = document.outlineRoot else {
      return []
    }
    return children(of: root, in: document)
  }

  public static func hasOutline(in document: PDFDocument) -> Bool {
    guard let root = document.outlineRoot else { return false }
    return root.numberOfChildren > 0
  }

  private static func children(of parent: PDFOutline, in document: PDFDocument) -> [OutlineNode] {
    var result: [OutlineNode] = []
    let count = parent.numberOfChildren
    for i in 0..<count {
      guard let child = parent.child(at: i) else { continue }
      let title = child.label ?? ""
      var pageIndex = 0
      if let page = child.destination?.page {
        let idx = document.index(for: page)
        if idx != NSNotFound {
          pageIndex = idx
        }
      } else if let goto = child.action as? PDFActionGoTo,
                let page = goto.destination.page {
        let idx = document.index(for: page)
        if idx != NSNotFound {
          pageIndex = idx
        }
      }
      result.append(
        OutlineNode(
          title: title,
          page: pageIndex,
          children: children(of: child, in: document)
        )
      )
    }
    return result
  }
}

public enum PdfMetadataHelper {
  private static let inspectionLimit = 5

  public static func hasTextLayer(in document: PDFDocument) -> Bool {
    let limit = min(inspectionLimit, document.pageCount)
    for i in 0..<limit {
      guard let text = document.page(at: i)?.string else { continue }
      if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        return true
      }
    }
    return false
  }

  public static func isForm(in document: PDFDocument) -> Bool {
    let limit = min(inspectionLimit, document.pageCount)
    for i in 0..<limit {
      guard let page = document.page(at: i) else { continue }
      for annotation in page.annotations {
        if let t = annotation.type, t == "Widget" || t == PDFAnnotationSubtype.widget.rawValue {
          return true
        }
      }
    }
    return false
  }

  public static func getDocumentInfo(uri: String, password: String?) throws -> DocumentInfoOutput {
    let url = try PdfSignatureSniffer.resolveFileURL(uri)
    try PdfSignatureSniffer.validatePdfFile(at: url)
    guard let doc = PDFDocument(url: url) else {
      throw EngineError(.corrupt, "PDF document could not be parsed")
    }
    if doc.isLocked {
      guard let pw = password, !pw.isEmpty else {
        throw EngineError(.passwordRequired, "Document requires a password")
      }
      if !doc.unlock(withPassword: pw) {
        throw EngineError(.wrongPassword, "Incorrect document password")
      }
    }
    var sizes: [PageSizeValue] = []
    sizes.reserveCapacity(doc.pageCount)
    for i in 0..<doc.pageCount {
      if let page = doc.page(at: i) {
        let box = page.bounds(for: .mediaBox)
        let rot = abs(page.rotation) % 180
        if rot == 90 {
          sizes.append(PageSizeValue(w: Double(box.height), h: Double(box.width)))
        } else {
          sizes.append(PageSizeValue(w: Double(box.width), h: Double(box.height)))
        }
      }
    }
    return DocumentInfoOutput(
      pageCount: doc.pageCount,
      pageSizes: sizes,
      hasTextLayer: hasTextLayer(in: doc)
    )
  }
}

public final class PdfThumbnailService {
  public static let shared = PdfThumbnailService()

  private let cache = NSCache<NSString, NSString>()
  private let queue = DispatchQueue(label: "expo.documentviewer.thumbnails", qos: .utility, attributes: .concurrent)
  private let log = OSLog(subsystem: "expo.documentviewer", category: "PdfThumbnailService")

  private init() {
    cache.countLimit = 64
    NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification,
      object: nil,
      queue: nil
    ) { [weak self] _ in
      self?.cache.removeAllObjects()
    }
  }

  public func renderThumbnail(
    uri: String,
    page: Int,
    width: Int,
    password: String?,
    completion: @escaping (Result<ThumbnailOutput, EngineError>) -> Void
  ) {
    queue.async { [weak self] in
      guard let self = self else { return }
      let signpostId = OSSignpostID(log: self.log)
      os_signpost(.begin, log: self.log, name: "thumbnail", signpostID: signpostId)
      defer { os_signpost(.end, log: self.log, name: "thumbnail", signpostID: signpostId) }

      do {
        let url = try PdfSignatureSniffer.resolveFileURL(uri)
        try PdfSignatureSniffer.validatePdfFile(at: url)
        guard let doc = PDFDocument(url: url) else {
          throw EngineError(.corrupt, "PDF document could not be parsed")
        }
        if doc.isLocked {
          guard let pw = password, !pw.isEmpty else {
            throw EngineError(.passwordRequired, "Document requires a password")
          }
          if !doc.unlock(withPassword: pw) {
            throw EngineError(.wrongPassword, "Incorrect document password")
          }
        }
        guard page >= 0, page < doc.pageCount, let pdfPage = doc.page(at: page) else {
          throw EngineError(.internalError, "Requested page index is out of range")
        }
        let targetWidth = max(1, width)
        let box = pdfPage.bounds(for: .mediaBox)
        let rot = abs(pdfPage.rotation) % 180
        let pageW = rot == 90 ? box.height : box.width
        let pageH = rot == 90 ? box.width : box.height
        let aspect = pageW > 0 ? pageH / pageW : 1.294
        let targetHeight = max(1, Int((CGFloat(targetWidth) * aspect).rounded()))

        let image = self.renderExactSize(page: pdfPage, width: targetWidth, height: targetHeight)
        guard let jpegData = image.jpegData(compressionQuality: 0.82) else {
          throw EngineError(.internalError, "Failed to encode thumbnail JPEG")
        }

        let cacheDir = try self.ensureCacheDirectory()
        let filename = "thumb_\(UUID().uuidString).jpg"
        let outURL = cacheDir.appendingPathComponent(filename)
        try jpegData.write(to: outURL, options: .atomic)

        completion(.success(ThumbnailOutput(uri: outURL.absoluteString, width: targetWidth, height: targetHeight)))
      } catch {
        completion(.failure(ErrorMapper.map(error)))
      }
    }
  }

  private func renderExactSize(page: PDFPage, width: Int, height: Int) -> UIImage {
    let size = CGSize(width: width, height: height)
    let format = UIGraphicsImageRendererFormat.default()
    format.scale = 1.0 // exact pixel dimensions matching requested width
    format.opaque = true
    let renderer = UIGraphicsImageRenderer(size: size, format: format)
    return renderer.image { ctx in
      UIColor.white.setFill()
      ctx.fill(CGRect(origin: .zero, size: size))
      let cg = ctx.cgContext
      cg.saveGState()
      cg.translateBy(x: 0, y: size.height)
      cg.scaleBy(x: 1, y: -1)
      let box = page.bounds(for: .mediaBox)
      let rot = abs(page.rotation) % 180
      let bw = rot == 90 ? box.height : box.width
      let bh = rot == 90 ? box.width : box.height
      if bw > 0 && bh > 0 {
        cg.scaleBy(x: size.width / bw, y: size.height / bh)
      }
      page.draw(with: .mediaBox, to: cg)
      cg.restoreGState()
    }
  }

  private func ensureCacheDirectory() throws -> URL {
    let fm = FileManager.default
    let base = fm.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
    let dir = base.appendingPathComponent("expo-document-viewer", isDirectory: true)
    if !fm.fileExists(atPath: dir.path) {
      try fm.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    return dir
  }
}
