import ExpoModulesCore

public class ExpoDocumentViewerModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ExpoDocumentViewer")

    AsyncFunction("getDocumentInfo") { (uri: String, password: String?, promise: Promise) in
      DispatchQueue.global(qos: .utility).async {
        do {
          let info = try PdfMetadataHelper.getDocumentInfo(uri: uri, password: password)
          promise.resolve(info.toDictionary())
        } catch {
          let mapped = ErrorMapper.map(error)
          promise.reject(mapped.code.rawValue, mapped.message)
        }
      }
    }

    AsyncFunction("getThumbnail") { (uri: String, page: Int, width: Int, password: String?, promise: Promise) in
      PdfThumbnailService.shared.renderThumbnail(uri: uri, page: page, width: width, password: password) { result in
        switch result {
        case .success(let output):
          promise.resolve(output.toDictionary())
        case .failure(let err):
          promise.reject(err.code.rawValue, err.message)
        }
      }
    }

    // MARK: Converting other file types

    AsyncFunction("identify") { (uri: String, promise: Promise) in
      Self.inBackground(promise) { try DocumentConverter.identify(uri) }
    }

    AsyncFunction("imageToPdf") { (uri: String, key: String, promise: Promise) in
      Self.inBackground(promise) { try DocumentConverter.imageToPdf(uri, key: key) }
    }

    AsyncFunction("readText") { (uri: String, format: String, promise: Promise) in
      Self.inBackground(promise) { try DocumentConverter.readText(uri, format: format) }
    }

    AsyncFunction("unpack") { (uri: String, key: String, promise: Promise) in
      Self.inBackground(promise) {
        do {
          return try DocumentConverter.unpack(uri, key: key)
        } catch {
          DocumentConverter.removeWorkFolder(key)
          throw error
        }
      }
    }

    AsyncFunction("htmlToPdf") { (html: String, key: String, page: [String: Double], truncated: Bool, promise: Promise) in
      Self.queue.async {
        do {
          let folder = try DocumentConverter.workFolder(key)
          let file = folder.appendingPathComponent("index.html")
          try Data(html.utf8).write(to: file)
          let setup = PageSetup(
            width: page["width"] ?? 595, height: page["height"] ?? 842,
            top: page["top"] ?? 0, right: page["right"] ?? 0, bottom: page["bottom"] ?? 0, left: page["left"] ?? 0
          )
          DispatchQueue.main.async {
            HtmlPdfRenderer.render(html: file, folder: folder, page: setup) { result in
              Self.inBackground(promise) {
                defer { DocumentConverter.removeWorkFolder(key) }
                return try DocumentConverter.store(try result.get(), key: key, truncated: truncated)
              }
            }
          }
        } catch {
          DocumentConverter.removeWorkFolder(key)
          Self.reject(promise, error)
        }
      }
    }

    AsyncFunction("clearConvertedFiles") { (promise: Promise) in
      Self.inBackground(promise) { try DocumentConverter.clear() }
    }

    View(DocumentView.self) {
      Events(
        "onLoad",
        "onFirstPageRendered",
        "onPageChange",
        "onScaleChange",
        "onPasswordRequired",
        "onSearchResult",
        "onSelectionChange",
        "onLinkPress",
        "onScrollIntent",
        "onTap",
        "onError"
      )

      Prop("sourceUri") { (view: DocumentView, uri: String?) in
        view.setSourceUri(uri)
      }

      Prop("initialPage") { (view: DocumentView, page: Int?) in
        view.setInitialPage(page)
      }

      Prop("contentInsets") { (view: DocumentView, insets: [String: Double]?) in
        view.setContentInsets(insets)
      }

      Prop("minScale") { (view: DocumentView, scale: Double?) in
        view.setMinScale(scale)
      }

      Prop("maxScale") { (view: DocumentView, scale: Double?) in
        view.setMaxScale(scale)
      }

      Prop("scrollIntentThresholds") { (view: DocumentView, thresholds: [String: Double]?) in
        view.setScrollIntentThresholds(thresholds)
      }

      Prop("accessibilityLabel") { (view: DocumentView, label: String?) in
        view.setViewerAccessibilityLabel(label)
      }

      Prop("accessibilityHint") { (view: DocumentView, hint: String?) in
        view.setViewerAccessibilityHint(hint)
      }

      AsyncFunction("goToPage") { (view: DocumentView, page: Int, animated: Bool) in
        view.goToPage(page, animated: animated)
      }

      AsyncFunction("unlock") { (view: DocumentView, password: String) in
        view.unlock(password)
      }

      AsyncFunction("search") { (view: DocumentView, query: String, caseSensitive: Bool) in
        view.search(query, caseSensitive: caseSensitive)
      }

      AsyncFunction("nextMatch") { (view: DocumentView) in
        view.nextMatch()
      }

      AsyncFunction("previousMatch") { (view: DocumentView) in
        view.previousMatch()
      }

      AsyncFunction("clearSearch") { (view: DocumentView) in
        view.clearSearch()
      }

      AsyncFunction("getSelectedText") { (view: DocumentView) -> String? in
        return view.getSelectedText()
      }

      AsyncFunction("getOutline") { (view: DocumentView) -> [[String: Any]] in
        return view.getOutline()
      }
    }

    // The first view is the module's default, so this one stays second.
    View(GifView.self) {
      ViewName("GifView")
      Events("onReady", "onScaleChange", "onTap", "onFail")
      Prop("sourceUri") { (view: GifView, uri: String?) in view.setSourceUri(uri) }
      Prop("contentInsets") { (view: GifView, insets: [String: Double]?) in view.setContentInsets(insets) }
      Prop("maxScale") { (view: GifView, scale: Double?) in view.setMaxScale(scale) }
      Prop("accessibilityLabel") { (view: GifView, label: String?) in view.setLabel(label) }
      Prop("accessibilityHint") { (view: GifView, hint: String?) in view.setHint(hint) }
    }
  }

  private static let queue = DispatchQueue(label: "expo.documentviewer.convert", qos: .userInitiated)

  private static func inBackground<T>(_ promise: Promise, _ work: @escaping () throws -> T) {
    queue.async {
      do {
        let value = try work()
        promise.resolve(value is Void ? nil : value)
      } catch {
        reject(promise, error)
      }
    }
  }

  private static func reject(_ promise: Promise, _ error: Error) {
    let mapped = ErrorMapper.map(error)
    promise.reject(mapped.code.rawValue, mapped.message)
  }
}
