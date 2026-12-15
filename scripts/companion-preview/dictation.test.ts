import { describe, expect, it } from 'bun:test'
import { localDictation, microphonePcm } from './dictation'

function wav(size = 640) {
    const file = Buffer.alloc(44 + size)
    file.write('RIFF')
    file.writeUInt32LE(36 + size, 4)
    file.write('WAVEfmt ', 8)
    file.writeUInt32LE(16, 16)
    file.writeUInt16LE(1, 20)
    file.writeUInt16LE(1, 22)
    file.writeUInt32LE(16000, 24)
    file.writeUInt32LE(32000, 28)
    file.writeUInt16LE(2, 32)
    file.writeUInt16LE(16, 34)
    file.write('data', 36)
    file.writeUInt32LE(size, 40)
    return file
}

describe('private microphone accelerator', () => {
    it('extracts original samples only from bounded mono PCM16 microphone input', () => {
        const file = wav()
        file.writeInt16LE(-311, 44)
        expect(microphonePcm(file.buffer as ArrayBuffer)?.readInt16LE(0)).toBe(-311)
        for (const index of [0, 4, 8, 16, 20, 22, 24, 28, 32, 34, 36, 40]) {
            const invalid = wav()
            invalid[index] ^= 1
            expect(microphonePcm(invalid.buffer as ArrayBuffer)).toBeUndefined()
        }
        for (const size of [0, 641, 960002]) expect(microphonePcm(wav(size).buffer as ArrayBuffer)).toBeUndefined()
    })
    it('requires explicit local paths and lets the Hub handle an absent worker', async () => {
        expect(localDictation()).toBeUndefined()
        expect(() => localDictation('python', 'model')).toThrow()
        const dictation = localDictation('/missing/voice-python', '/missing/model')!
        dictation.warm()
        expect(await dictation.hear(wav().buffer as ArrayBuffer, [], new AbortController().signal)).toBeUndefined()
    })
})
