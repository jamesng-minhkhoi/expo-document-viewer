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
  }
}
