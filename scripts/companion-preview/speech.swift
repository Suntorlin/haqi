// Optional macOS preview helper. One UTF-8 line in, one base64 WAV line out.
// Stdin is a private pipe. Never play, log or save the text or its audio.
import AVFoundation
import Foundation

private let synthesizer = AVSpeechSynthesizer()
private let voice = AVSpeechSynthesisVoice(language: "zh-CN")

private func wave(_ pcm: Data, rate: Int) -> Data {
    var bytes = Data()
    func tag(_ text: String) { bytes.append(contentsOf: text.utf8) }
    func field(_ n: Int, size: Int = 4) {
        var value = UInt32(n).littleEndian
        withUnsafeBytes(of: &value) { bytes.append(contentsOf: $0.prefix(size)) }
    }
    tag("RIFF"); field(36 + pcm.count); tag("WAVEfmt "); field(16)
    field(1, size: 2); field(1, size: 2); field(rate); field(rate * 2)
    field(2, size: 2); field(16, size: 2)
    tag("data"); field(pcm.count); bytes.append(pcm)
    return bytes
}

private func render(_ line: String) -> Data {
    guard let voice, !line.isEmpty, line.utf8.count <= 4096 else { exit(1) }
    let utterance = AVSpeechUtterance(string: line)
    utterance.voice = voice
    utterance.rate = 0.52
    let complete = DispatchSemaphore(value: 0)
    var samples = Data()
    var rate = 0
    // The voice can emit more than one terminal buffer. Keep state per
    // utterance and send exactly one reply, even for back-to-back renders.
    synthesizer.write(utterance) { raw in
        guard let buffer = raw as? AVAudioPCMBuffer else { exit(1) }
        let count = Int(buffer.frameLength)
        if count == 0 { complete.signal(); return }
        let hz = Int(buffer.format.sampleRate)
        guard buffer.format.channelCount == 1, (8000...48000).contains(hz),
              rate == 0 || rate == hz, samples.count + count * 2 <= 8_000_000 else { exit(1) }
        rate = hz
        if let channel = buffer.floatChannelData?.pointee {
            var values = [Int16](repeating: 0, count: count)
            for i in 0..<count {
                values[i] = Int16(max(-1, min(1, channel[i])) * 32767).littleEndian
            }
            values.withUnsafeBytes { samples.append(contentsOf: $0) }
        } else if let channel = buffer.int16ChannelData?.pointee {
            samples.append(UnsafeRawPointer(channel).assumingMemoryBound(to: UInt8.self), count: count * 2)
        } else { exit(1) }
    }
    while complete.wait(timeout: .now()) == .timedOut {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.003))
    }
    guard !samples.isEmpty else { exit(1) }
    return wave(samples, rate: rate)
}

while let line = readLine() {
    autoreleasepool {
        let wav = render(line)
        print(wav.base64EncodedString())
        fflush(stdout)
    }
}
