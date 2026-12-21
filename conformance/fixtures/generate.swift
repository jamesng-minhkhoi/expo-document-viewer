import CoreGraphics
import Foundation
import PDFKit
import AppKit

// Deterministic PDF fixture generator for expo-document-viewer conformance and benchmarks.
// Uses only macOS system frameworks (CoreGraphics, PDFKit, AppKit).

let fm = FileManager.default
let outputDirURL: URL = {
    let args = CommandLine.arguments
    if let idx = args.firstIndex(of: "--out"), idx + 1 < args.count {
        return URL(fileURLWithPath: args[idx + 1], isDirectory: true)
    }
    return URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        .appendingPathComponent("conformance/fixtures", isDirectory: true)
}()
let includeLarge = CommandLine.arguments.contains("--include-large")

try fm.createDirectory(at: outputDirURL, withIntermediateDirectories: true)

let pageRect = CGRect(x: 0, y: 0, width: 612, height: 792) // US Letter

func drawText(_ text: String, in context: CGContext, rect: CGRect, fontSize: CGFloat = 18, bold: Bool = false) {
    let nsContext = NSGraphicsContext(cgContext: context, flipped: false)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = nsContext

    let font = bold ? NSFont.boldSystemFont(ofSize: fontSize) : NSFont.systemFont(ofSize: fontSize)
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineSpacing = 4
    let attrs: [NSAttributedString.Key: Any] = [
        .font: font,
        .foregroundColor: NSColor.black,
        .paragraphStyle: paragraph
    ]
    let attrStr = NSAttributedString(string: text, attributes: attrs)
    attrStr.draw(in: rect)

    NSGraphicsContext.restoreGraphicsState()
}

func makeTextPDFData(pages: [(title: String, body: String, rect: CGRect, rotation: Int?)], metadataTitle: String) -> Data {
    let data = NSMutableData()
    guard let consumer = CGDataConsumer(data: data as CFMutableData) else {
        fatalError("Failed to create CGDataConsumer")
    }
    var mediaBox = pageRect
    let info: [CFString: Any] = [
        kCGPDFContextTitle: metadataTitle,
        kCGPDFContextAuthor: "expo-document-viewer",
        kCGPDFContextCreator: "generate.swift"
    ]
    guard let ctx = CGContext(consumer: consumer, mediaBox: &mediaBox, info as CFDictionary) else {
        fatalError("Failed to create CGContext")
    }

    for page in pages {
        var box = page.rect
        let boxData = Data(bytes: &box, count: MemoryLayout<CGRect>.size)
        var pageInfo: [CFString: Any] = [kCGPDFContextMediaBox: boxData]
        if let rot = page.rotation {
            // CoreGraphics doesn't have a public kCGPDFContextRotate key; we apply it via PDFKit post-process if needed.
            _ = rot
            _ = pageInfo
        }
        ctx.beginPDFPage(pageInfo as CFDictionary)
        ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        ctx.fill(box)
        // Dark header bar so screenshots clearly show non-blank rendered page content.
        ctx.setFillColor(CGColor(red: 0.12, green: 0.25, blue: 0.45, alpha: 1))
        ctx.fill(CGRect(x: 40, y: box.height - 108, width: box.width - 80, height: 68))

        let titleColor = NSColor.white
        let nsContext = NSGraphicsContext(cgContext: ctx, flipped: false)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = nsContext
        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.boldSystemFont(ofSize: 28),
            .foregroundColor: titleColor
        ]
        NSAttributedString(string: page.title, attributes: titleAttrs)
            .draw(in: CGRect(x: 56, y: box.height - 96, width: box.width - 112, height: 48))
        NSGraphicsContext.restoreGraphicsState()

        drawText(page.body, in: ctx, rect: CGRect(x: 48, y: 60, width: box.width - 96, height: box.height - 200), fontSize: 16)
        ctx.endPDFPage()
    }

    ctx.closePDF()
    return data as Data
}

func writeFile(_ name: String, data: Data) throws -> URL {
    let url = outputDirURL.appendingPathComponent(name)
    try data.write(to: url, options: .atomic)
    return url
}

// 1. single-page.pdf
let singleData = makeTextPDFData(
    pages: [(
        title: "Single Page Fixture",
        body: "expo-document-viewer Phase 1 test fixture.\n\nThis is page 1 of a 1-page PDF document.\nContains selectable, searchable text.\n\nUnique marker: EDV_SINGLE_PAGE_OK",
        rect: pageRect,
        rotation: nil
    )],
    metadataTitle: "Single Page Fixture"
)
_ = try writeFile("single-page.pdf", data: singleData)

// 2. fifty-pages.pdf (known unique term on pages 7, 23, 45 — 0-based: 6, 22, 44)
let uniqueTerm = "QUARTZ_NEEDLE_9847"
let fiftyPages: [(String, String, CGRect, Int?)] = (0..<50).map { i in
    let hasTerm = (i == 6 || i == 22 || i == 44)
    let body = "Page \(i + 1) of 50.\n\nLorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.\n" +
        (hasTerm ? "\nSearch target: \(uniqueTerm)\n" : "\nStandard body paragraph without target token.\n") +
        "\nFooter index: \(i)"
    return ("Page \(i + 1)", body, pageRect, nil)
}
_ = try writeFile("fifty-pages.pdf", data: makeTextPDFData(pages: fiftyPages, metadataTitle: "Fifty Pages Fixture"))

// 3. hundred-pages.pdf
let hundredPages: [(String, String, CGRect, Int?)] = (0..<100).map { i in
    let hasTerm = (i == 12 || i == 55 || i == 89)
    let body = "Page \(i + 1) of 100.\n\nBenchmark search fixture paragraph for R11 smoke testing.\n" +
        (hasTerm ? "\nBenchmark target: \(uniqueTerm)\n" : "\nRegular filler line for realistic page indexing.\n")
    return ("Page \(i + 1) / 100", body, pageRect, nil)
}
_ = try writeFile("hundred-pages.pdf", data: makeTextPDFData(pages: hundredPages, metadataTitle: "Hundred Pages Fixture"))

// 4. protected.pdf
let protectedURL = outputDirURL.appendingPathComponent("protected.pdf")
guard let docToProtect = PDFDocument(data: makeTextPDFData(
    pages: [(
        title: "Protected Fixture",
        body: "Unlocked successfully!\n\nThis PDF requires a user password to read.\n\nMarker: EDV_PROTECTED_UNLOCKED",
        rect: pageRect,
        rotation: nil
    )],
    metadataTitle: "Protected Fixture"
)) else {
    fatalError("Failed to create PDFDocument for protection")
}
let userPassword = "test-open-pw"
let ownerPassword = "test-owner-pw"
let wroteProtected = docToProtect.write(to: protectedURL, withOptions: [
    .userPasswordOption: userPassword,
    .ownerPasswordOption: ownerPassword
])
guard wroteProtected else { fatalError("Failed to write protected.pdf") }

// 5. links-and-outline.pdf (5 pages with outline tree + external URL link + internal GoTo link)
let linksRaw = makeTextPDFData(
    pages: [
        ("Links and Outline - Page 1",
         "Tap the blue box above to trigger an external link (https://example.com/edv-test).\n\n\n\n\n\n\n\n\n\n\n\nTap the green box below to jump to Page 4 (index 3).",
         pageRect, nil),
        ("Chapter 1 Detail", "This is page 2 (index 1).", pageRect, nil),
        ("Chapter 2", "This is page 3 (index 2). Contains Section 2.1 on the next page.", pageRect, nil),
        ("Section 2.1", "Target of internal GoTo link from page 1. Page 4 (index 3).", pageRect, nil),
        ("Chapter 3", "Final page of links-and-outline fixture. Page 5 (index 4).", pageRect, nil)
    ],
    metadataTitle: "Links and Outline Fixture"
)
guard let linksDoc = PDFDocument(data: linksRaw),
      let page0 = linksDoc.page(at: 0),
      let page2 = linksDoc.page(at: 2),
      let page3 = linksDoc.page(at: 3),
      let page4 = linksDoc.page(at: 4) else {
    fatalError("Failed to prepare links-and-outline PDFDocument")
}

// Add large visible link boxes on page 0 so UI taps hit reliably.
let extBounds = CGRect(x: 56, y: 420, width: 500, height: 110)
let extAnnot = PDFAnnotation(bounds: extBounds, forType: .link, withProperties: nil)
extAnnot.url = URL(string: "https://example.com/edv-test")
extAnnot.color = NSColor.systemBlue
let extBorder = PDFBorder()
extBorder.lineWidth = 4
extAnnot.border = extBorder
page0.addAnnotation(extAnnot)

let gotoBounds = CGRect(x: 56, y: 180, width: 500, height: 110)
let gotoAnnot = PDFAnnotation(bounds: gotoBounds, forType: .link, withProperties: nil)
gotoAnnot.destination = PDFDestination(page: page3, at: CGPoint(x: 0, y: pageRect.height))
gotoAnnot.color = NSColor.systemGreen
let gotoBorder = PDFBorder()
gotoBorder.lineWidth = 4
gotoAnnot.border = gotoBorder
page0.addAnnotation(gotoAnnot)

// Add PDF outline tree:
//   Chapter 1 -> page 0
//   Chapter 2 -> page 2
//     Section 2.1 -> page 3
//   Chapter 3 -> page 4
let outlineRoot = PDFOutline()
let ch1 = PDFOutline()
ch1.label = "Chapter 1"
ch1.destination = PDFDestination(page: page0, at: CGPoint(x: 0, y: pageRect.height))

let ch2 = PDFOutline()
ch2.label = "Chapter 2"
ch2.destination = PDFDestination(page: page2, at: CGPoint(x: 0, y: pageRect.height))

let sec21 = PDFOutline()
sec21.label = "Section 2.1"
sec21.destination = PDFDestination(page: page3, at: CGPoint(x: 0, y: pageRect.height))
ch2.insertChild(sec21, at: 0)

let ch3 = PDFOutline()
ch3.label = "Chapter 3"
ch3.destination = PDFDestination(page: page4, at: CGPoint(x: 0, y: pageRect.height))

outlineRoot.insertChild(ch1, at: 0)
outlineRoot.insertChild(ch2, at: 1)
outlineRoot.insertChild(ch3, at: 2)
linksDoc.outlineRoot = outlineRoot

let linksURL = outputDirURL.appendingPathComponent("links-and-outline.pdf")
guard linksDoc.write(to: linksURL) else { fatalError("Failed to write links-and-outline.pdf") }

// 6. mixed-sizes.pdf (portrait, landscape, rotated 90 deg, tall)
let mixedRaw = makeTextPDFData(
    pages: [
        ("Portrait Letter", "Page 1: 612 x 792 portrait.", CGRect(x: 0, y: 0, width: 612, height: 792), nil),
        ("Landscape Letter", "Page 2: 792 x 612 landscape.", CGRect(x: 0, y: 0, width: 792, height: 612), nil),
        ("Rotated 90 deg", "Page 3: rotated 90 degrees clockwise.", CGRect(x: 0, y: 0, width: 612, height: 792), 90),
        ("Compact Square", "Page 4: 400 x 400 square page.", CGRect(x: 0, y: 0, width: 400, height: 400), nil)
    ],
    metadataTitle: "Mixed Sizes Fixture"
)
guard let mixedDoc = PDFDocument(data: mixedRaw) else { fatalError("Failed to create mixed-sizes doc") }
mixedDoc.page(at: 2)?.rotation = 90
let mixedURL = outputDirURL.appendingPathComponent("mixed-sizes.pdf")
guard mixedDoc.write(to: mixedURL) else { fatalError("Failed to write mixed-sizes.pdf") }

// 7. no-text.pdf (image-only PDF so hasTextLayer == false)
let imgSize = NSSize(width: 612, height: 792)
let bitmap = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: Int(imgSize.width),
    pixelsHigh: Int(imgSize.height),
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
NSColor.white.setFill()
NSRect(origin: .zero, size: imgSize).fill()
NSColor(calibratedRed: 0.85, green: 0.45, blue: 0.15, alpha: 1).setFill()
NSRect(x: 80, y: 400, width: 452, height: 220).fill()
NSColor(calibratedRed: 0.15, green: 0.15, blue: 0.15, alpha: 1).setFill()
NSRect(x: 120, y: 180, width: 372, height: 120).fill()
NSGraphicsContext.restoreGraphicsState()

let noTextData = NSMutableData()
var ntBox = pageRect
let ntConsumer = CGDataConsumer(data: noTextData as CFMutableData)!
let ntCtx = CGContext(consumer: ntConsumer, mediaBox: &ntBox, nil)!
ntCtx.beginPDFPage(nil)
if let cgImg = bitmap.cgImage {
    ntCtx.draw(cgImg, in: pageRect)
}
ntCtx.endPDFPage()
ntCtx.closePDF()
_ = try writeFile("no-text.pdf", data: noTextData as Data)

// 8. corrupt.pdf (truncated PDF)
let truncated = singleData.prefix(min(120, singleData.count))
_ = try writeFile("corrupt.pdf", data: Data(truncated))

// 9. zero-byte.pdf
_ = try writeFile("zero-byte.pdf", data: Data())

// 10. not-a-pdf.pdf
_ = try writeFile("not-a-pdf.pdf", data: Data("This is plain text, not a PDF document.\n".utf8))

// Optional large fixture (not committed)
if includeLarge {
    let scanData = NSMutableData()
    var sBox = pageRect
    let sConsumer = CGDataConsumer(data: scanData as CFMutableData)!
    let sCtx = CGContext(consumer: sConsumer, mediaBox: &sBox, nil)!
    if let cgImg = bitmap.cgImage {
        for _ in 0..<50 {
            sCtx.beginPDFPage(nil)
            sCtx.draw(cgImg, in: pageRect)
            sCtx.endPDFPage()
        }
    }
    sCtx.closePDF()
    _ = try writeFile("scanned-50-pages.pdf", data: scanData as Data)
}

print("Generated fixtures in \(outputDirURL.path)")
