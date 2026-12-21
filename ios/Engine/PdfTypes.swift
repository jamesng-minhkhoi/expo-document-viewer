import Foundation

// Pure Swift types for the document viewer engine layer.
// Intentionally imports NO Expo or React Native modules (SDD section 3).

public enum ViewerErrorCode: String, Equatable {
  case fileNotFound = "FILE_NOT_FOUND"
  case notAPdf = "NOT_A_PDF"
  case corrupt = "CORRUPT"
  case passwordRequired = "PASSWORD_REQUIRED"
  case wrongPassword = "WRONG_PASSWORD"
  case unsupportedFormat = "UNSUPPORTED_FORMAT"
  case unsupportedFeature = "UNSUPPORTED_FEATURE"
  case outOfMemory = "OUT_OF_MEMORY"
  case engineUnavailable = "ENGINE_UNAVAILABLE"
  case cancelled = "CANCELLED"
  case internalError = "INTERNAL"
}

public struct EngineError: Error, Equatable {
  public let code: ViewerErrorCode
  public let message: String

  public init(_ code: ViewerErrorCode, _ message: String) {
    self.code = code
    self.message = message
  }
}

public struct EdgeInsetsValue: Equatable {
  public let top: Double
  public let bottom: Double
  public let left: Double
  public let right: Double

  public static let zero = EdgeInsetsValue(top: 0, bottom: 0, left: 0, right: 0)

  public init(top: Double, bottom: Double, left: Double, right: Double) {
    self.top = top
    self.bottom = bottom
    self.left = left
    self.right = right
  }
}

public struct OutlineNode: Equatable {
  public let title: String
  public let page: Int
  public let children: [OutlineNode]

  public init(title: String, page: Int, children: [OutlineNode]) {
    self.title = title
    self.page = page
    self.children = children
  }

  public func toDictionary() -> [String: Any] {
    return [
      "title": title,
      "page": page,
      "children": children.map { $0.toDictionary() }
    ]
  }
}

public struct PageSizeValue: Equatable {
  public let w: Double
  public let h: Double

  public func toDictionary() -> [String: Any] {
    return ["w": w, "h": h]
  }
}

public struct DocumentInfoOutput: Equatable {
  public let pageCount: Int
  public let pageSizes: [PageSizeValue]
  public let hasTextLayer: Bool

  public func toDictionary() -> [String: Any] {
    return [
      "pageCount": pageCount,
      "pageSizes": pageSizes.map { $0.toDictionary() },
      "hasTextLayer": hasTextLayer
    ]
  }
}

public struct ThumbnailOutput: Equatable {
  public let uri: String
  public let width: Int
  public let height: Int

  public func toDictionary() -> [String: Any] {
    return [
      "uri": uri,
      "width": width,
      "height": height
    ]
  }
}

public struct LoadMetadata: Equatable {
  public let pageCount: Int
  public let hasTextLayer: Bool
  public let hasOutline: Bool
  public let isForm: Bool
}

public struct SearchUpdate: Equatable {
  public let count: Int
  public let index: Int
  public let done: Bool
}

public struct LinkAction: Equatable {
  public let url: String?
  public let page: Int?
}

/// Validates a local file:// URI and checks the %PDF- magic header within the first 1024 bytes.
public enum PdfSignatureSniffer {
  public static let pdfHeader = Data("%PDF-".utf8)
  public static let maxSniffBytes = 1024

  public static func resolveFileURL(_ uriString: String) throws -> URL {
    guard !uriString.isEmpty else {
      throw EngineError(.fileNotFound, "Document URI is empty")
    }
    guard let url = URL(string: uriString), url.scheme == "file" else {
      throw EngineError(.unsupportedFormat, "Only local file:// URIs are supported")
    }
    return url
  }

  public static func validatePdfFile(at url: URL) throws {
    let fm = FileManager.default
    var isDir: ObjCBool = false
    guard fm.fileExists(atPath: url.path, isDirectory: &isDir), !isDir.boolValue else {
      throw EngineError(.fileNotFound, "Document file was not found")
    }
    guard let attrs = try? fm.attributesOfItem(atPath: url.path),
          let size = attrs[.size] as? NSNumber else {
      throw EngineError(.corrupt, "Document file metadata could not be read")
    }
    if size.int64Value == 0 {
      throw EngineError(.corrupt, "Document file is empty")
    }
    let handle: FileHandle
    do {
      handle = try FileHandle(forReadingFrom: url)
    } catch {
      throw EngineError(.fileNotFound, "Document file could not be opened")
    }
    defer { try? handle.close() }

    let prefix = handle.readData(ofLength: maxSniffBytes)
    guard !prefix.isEmpty else {
      throw EngineError(.corrupt, "Document file is empty")
    }
    guard prefix.range(of: pdfHeader) != nil else {
      throw EngineError(.notAPdf, "File does not contain a PDF header signature")
    }
  }
}

public enum ErrorMapper {
  public static func map(_ error: Error) -> EngineError {
    if let engineErr = error as? EngineError {
      return engineErr
    }
    let ns = error as NSError
    if ns.domain == NSCocoaErrorDomain && ns.code == NSFileReadNoSuchFileError {
      return EngineError(.fileNotFound, "Document file was not found")
    }
    if ns.domain == NSPOSIXErrorDomain && ns.code == ENOMEM {
      return EngineError(.outOfMemory, "Insufficient memory to open document")
    }
    return EngineError(.internalError, "Unexpected document engine error (\(type(of: error)))")
  }
}
