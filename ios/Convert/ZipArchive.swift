import Compression
import Foundation

/// Reads the ZIP container of Office files. Foundation has no public ZIP reader.
struct ZipArchive {
  struct Entry {
    let name: String
    let method: Int
    let compressedSize: Int
    let size: Int
    let offset: Int
  }

  let entries: [Entry]
  private let data: Data

  init(url: URL) throws {
    data = try Data(contentsOf: url, options: .mappedIfSafe)
    let bad = EngineError(.corrupt, "Office file could not be unpacked")
    // The end record sits in the last 64 KB, after an optional comment.
    var end = data.count - 22
    let limit = max(0, data.count - 22 - 0xffff)
    while end >= limit, end >= 0, data.u32(end) != 0x0605_4b50 { end -= 1 }
    guard end >= limit, end >= 0 else { throw bad }
    let count = data.u16(end + 10)
    var at = data.u32(end + 16)
    var found: [Entry] = []
    for _ in 0..<count {
      guard at + 46 <= data.count, data.u32(at) == 0x0201_4b50 else { throw bad }
      let nameLength = data.u16(at + 28)
      guard at + 46 + nameLength <= data.count else { throw bad }
      let name = String(decoding: data[(at + 46)..<(at + 46 + nameLength)], as: UTF8.self)
      found.append(Entry(name: name, method: data.u16(at + 10), compressedSize: data.u32(at + 20), size: data.u32(at + 24), offset: data.u32(at + 42)))
      at += 46 + nameLength + data.u16(at + 30) + data.u16(at + 32)
    }
    entries = found
  }

  /// Never produces more bytes than the entry claims, so a file cannot grow without end.
  func read(_ entry: Entry) throws -> Data {
    let bad = EngineError(.corrupt, "Office file could not be unpacked")
    guard entry.offset + 30 <= data.count, data.u32(entry.offset) == 0x0403_4b50 else { throw bad }
    let start = entry.offset + 30 + data.u16(entry.offset + 26) + data.u16(entry.offset + 28)
    guard start + entry.compressedSize <= data.count else { throw bad }
    let packed = data[start..<(start + entry.compressedSize)]
    if entry.size == 0 { return Data() }
    if entry.method == 0 { return Data(packed) }
    guard entry.method == 8 else { throw bad }
    var out = Data(count: entry.size)
    let written = out.withUnsafeMutableBytes { target in
      packed.withUnsafeBytes { source in
        compression_decode_buffer(target.bindMemory(to: UInt8.self).baseAddress!, entry.size, source.bindMemory(to: UInt8.self).baseAddress!, packed.count, nil, COMPRESSION_ZLIB)
      }
    }
    guard written == entry.size else { throw bad }
    return out
  }
}

private extension Data {
  func u16(_ at: Int) -> Int {
    guard at >= 0, at + 2 <= count else { return 0 }
    return Int(self[at]) | Int(self[at + 1]) << 8
  }

  func u32(_ at: Int) -> Int { u16(at) | u16(at + 2) << 16 }
}
