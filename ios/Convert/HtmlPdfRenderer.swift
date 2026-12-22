import PDFKit
import UIKit
import WebKit

struct PageSetup {
  let width: Double
  let height: Double
  let top: Double
  let right: Double
  let bottom: Double
  let left: Double
}

/// Prints HTML to a PDF in a web view that is never shown, runs none of the document's scripts and cannot reach the network.
@MainActor
final class HtmlPdfRenderer: NSObject, WKNavigationDelegate {
  private static var active: Set<HtmlPdfRenderer> = []
  private static let timeout = 60.0

  private let webView: WKWebView
  private let page: PageSetup
  private let done: (Result<Data, EngineError>) -> Void
  private var finished = false

  static func render(html: URL, folder: URL, page: PageSetup, done: @escaping (Result<Data, EngineError>) -> Void) {
    let renderer = HtmlPdfRenderer(page: page, done: done)
    active.insert(renderer)
    renderer.webView.loadFileURL(html, allowingReadAccessTo: folder)
    DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { renderer.fail("Converting the document took too long") }
  }

  private init(page: PageSetup, done: @escaping (Result<Data, EngineError>) -> Void) {
    let config = WKWebViewConfiguration()
    config.defaultWebpagePreferences.allowsContentJavaScript = false
    config.websiteDataStore = .nonPersistent()
    webView = WKWebView(frame: CGRect(x: 0, y: 0, width: page.width - page.left - page.right, height: page.height), configuration: config)
    self.page = page
    self.done = done
    super.init()
    webView.navigationDelegate = self
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    decisionHandler(action.request.url?.isFileURL == true ? .allow : .cancel)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard !finished else { return }
    let renderer = FixedPageRenderer(page)
    renderer.addPrintFormatter(webView.viewPrintFormatter(), startingAtPageAt: 0)
    let data = NSMutableData()
    UIGraphicsBeginPDFContextToData(data, renderer.paperRect, nil)
    let count = max(1, renderer.numberOfPages)
    renderer.prepare(forDrawingPages: NSRange(location: 0, length: count))
    for i in 0..<count {
      UIGraphicsBeginPDFPage()
      renderer.drawPage(at: i, in: UIGraphicsGetPDFContextBounds())
    }
    UIGraphicsEndPDFContext()
    webView.evaluateJavaScript(PdfLinks.script) { [weak self] value, _ in
      guard let self = self, !self.finished else { return }
      let pdf = data as Data
      guard let found = PdfLinks(value) else { return self.finish(.success(pdf)) }
      DispatchQueue.global(qos: .userInitiated).async {
        let linked = found.add(to: pdf)
        DispatchQueue.main.async { self.finish(.success(linked)) }
      }
    }
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail("Document could not be laid out") }
  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { fail("Document could not be laid out") }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(.failure(EngineError(.outOfMemory, "Insufficient memory to convert the document"))) }

  private func fail(_ message: String) { finish(.failure(EngineError(.internalError, message))) }

  private func finish(_ result: Result<Data, EngineError>) {
    guard !finished else { return }
    finished = true
    webView.navigationDelegate = nil
    HtmlPdfRenderer.active.remove(self)
    done(result)
  }
}

private final class FixedPageRenderer: UIPrintPageRenderer {
  private let page: PageSetup

  init(_ page: PageSetup) {
    self.page = page
    super.init()
  }

  override var paperRect: CGRect { CGRect(x: 0, y: 0, width: page.width, height: page.height) }
  override var printableRect: CGRect {
    CGRect(x: page.left, y: page.top, width: page.width - page.left - page.right, height: page.height - page.top - page.bottom)
  }
}
