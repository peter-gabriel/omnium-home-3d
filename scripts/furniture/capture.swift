// Object Capture (Apple RealityKit) on the command line: photos or a video of one object -> OBJ with textures.
// Runs only on a Mac (Apple Silicon, or Intel with a 4 GB+ AMD GPU), macOS 12 or newer. Everything stays local.
//
// usage: capture <photos folder | video file> <output folder> [preview|reduced|medium|full] [frames]
//   frames: how many frames to take from a video (default 60)

import AVFoundation
import Foundation
import RealityKit

func fail(_ msg: String) -> Never {
  FileHandle.standardError.write((msg + "\n").data(using: .utf8)!)
  exit(1)
}

let args = CommandLine.arguments
guard args.count >= 3 else { fail("usage: capture <photos folder | video file> <output folder> [preview|reduced|medium|full] [frames]") }
let input = URL(fileURLWithPath: args[1])
let output = URL(fileURLWithPath: args[2], isDirectory: true)
let detailName = args.count > 3 ? args[3] : "reduced"
let frameCount = args.count > 4 ? Int(args[4]) ?? 60 : 60

guard PhotogrammetrySession.isSupported else { fail("Object Capture is not supported on this Mac.") }

let detail: PhotogrammetrySession.Request.Detail
switch detailName {
case "preview": detail = .preview
case "medium": detail = .medium
case "full": detail = .full
default: detail = .reduced
}

/// a video becomes a folder of evenly spaced frames
func extractFrames(_ video: URL, count: Int) throws -> URL {
  let dir = FileManager.default.temporaryDirectory.appendingPathComponent("capture-frames-\(UUID().uuidString)", isDirectory: true)
  try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  let asset = AVURLAsset(url: video)
  let gen = AVAssetImageGenerator(asset: asset)
  gen.appliesPreferredTrackTransform = true
  gen.requestedTimeToleranceBefore = .zero
  gen.requestedTimeToleranceAfter = .zero
  let duration = CMTimeGetSeconds(asset.duration)
  guard duration > 0 else { fail("Could not read the video.") }
  for i in 0..<count {
    let t = CMTime(seconds: duration * (Double(i) + 0.5) / Double(count), preferredTimescale: 600)
    let img = try gen.copyCGImage(at: t, actualTime: nil)
    let url = dir.appendingPathComponent(String(format: "frame-%03d.jpg", i))
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, "public.jpeg" as CFString, 1, nil) else { continue }
    CGImageDestinationAddImage(dest, img, [kCGImageDestinationLossyCompressionQuality: 0.92] as CFDictionary)
    CGImageDestinationFinalize(dest)
  }
  print("frames: \(count) from \(video.lastPathComponent)")
  return dir
}

var isDir: ObjCBool = false
guard FileManager.default.fileExists(atPath: input.path, isDirectory: &isDir) else { fail("Not found: \(input.path)") }
let photos = isDir.boolValue ? input : try extractFrames(input, count: frameCount)

try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)

var config = PhotogrammetrySession.Configuration()
config.featureSensitivity = .high
config.sampleOrdering = isDir.boolValue ? .unordered : .sequential

let session = try PhotogrammetrySession(input: photos, configuration: config)
// a folder as the output makes RealityKit write OBJ + MTL + textures
let request = PhotogrammetrySession.Request.modelFile(url: output, detail: detail)

let done = DispatchSemaphore(value: 0)
var failed = false
Task {
  do {
    for try await out in session.outputs {
      switch out {
      case .requestProgress(_, let fraction):
        print(String(format: "progress: %3.0f%%", fraction * 100))
      case .requestComplete:
        print("done: \(output.path)")
      case .requestError(_, let error):
        FileHandle.standardError.write("error: \(error)\n".data(using: .utf8)!)
        failed = true
      case .invalidSample(let id, let reason):
        print("skipped photo \(id): \(reason)")
      case .processingComplete:
        done.signal()
      default:
        break
      }
    }
  } catch {
    FileHandle.standardError.write("error: \(error)\n".data(using: .utf8)!)
    failed = true
    done.signal()
  }
}
try session.process(requests: [request])
done.wait()
exit(failed ? 1 : 0)
