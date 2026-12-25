// Run after a Release build. Only Node and ffmpeg are required.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { execFileSync: run } = require('node:child_process')

const worker = path.resolve(__dirname, '../worker/bin/Release/net8.0-windows/MusicBoxWorker.exe')
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'moonstone-test-'))
const game = path.join(dir, 'imopara3')
const outDir = path.join(dir, 'out')
const jsonPath = path.join(dir, 'scan.json')

const oggCrcTable = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let r = i << 24
    for (let j = 0; j < 8; j++) {
      r = (r & 0x80000000) !== 0 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0
    }
    table[i] = r >>> 0
  }
  return table
})()

function computeOggCrc(page) {
  let crc = 0
  for (let i = 0; i < page.length; i++) {
    const b = i >= 22 && i < 26 ? 0 : page[i]
    crc = ((crc << 8) ^ oggCrcTable[((crc >>> 24) ^ b) & 0xff]) >>> 0
  }
  return crc >>> 0
}

function parseOggPages(buf, count = 3) {
  const pages = []
  let off = 0
  while (off < buf.length && pages.length < count) {
    assert.equal(buf.toString('ascii', off, off + 4), 'OggS')
    const nseg = buf[off + 26]
    let bodyLen = 0
    for (let i = 0; i < nseg; i++) bodyLen += buf[off + 27 + i]
    const totalLen = 27 + nseg + bodyLen
    pages.push({
      off,
      nseg,
      segs: buf.subarray(off + 27, off + 27 + nseg),
      body: buf.subarray(off + 27 + nseg, off + totalLen),
      totalLen
    })
    off += totalLen
  }
  return pages
}

function makeStandardOgg(freq, duration) {
  return run('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${duration}:sample_rate=44100`,
    '-ac', '2', '-c:a', 'libvorbis', '-b:a', '192k', '-f', 'ogg', '-'
  ])
}

function makeWav(outPath, freq, duration) {
  run('ffmpeg', [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${duration}:sample_rate=44100`,
    '-ac', '2', '-c:a', 'pcm_s16le', '-f', 'wav', outPath
  ])
}

function rebuildCommentHeader50(oggBuf) {
  const pages = parseOggPages(oggBuf, 3)
  let commentLen = 0
  for (const s of pages[1].segs) {
    commentLen += s
    if (s < 255) break
  }
  const setupPacket = pages[1].body.subarray(commentLen)
  assert.equal(setupPacket.length, 3683)

  const page0 = Buffer.from(oggBuf.subarray(0, pages[0].totalLen))
  assert.equal(page0.length, 58)
  const serial = page0.readUInt32LE(14)

  const pkt2 = Buffer.alloc(50)
  pkt2[0] = 0x03
  pkt2.write('vorbis', 1, 'ascii')
  pkt2.writeUInt32LE(34, 7)
  pkt2.write('Xiph.Org libVorbis I 20120203     ', 11, 'ascii')
  pkt2.writeUInt32LE(0, 45)
  pkt2[49] = 0x01

  const lacing1 = Buffer.alloc(16)
  lacing1[0] = 50
  lacing1.fill(255, 1, 15)
  lacing1[15] = 113

  const page1 = Buffer.alloc(27 + 16 + 50 + 3683)
  page1.write('OggS', 0, 'ascii')
  page1[4] = 0
  page1[5] = 0
  page1.writeBigUInt64LE(0n, 6)
  page1.writeUInt32LE(serial, 14)
  page1.writeUInt32LE(1, 18)
  page1.writeUInt32LE(0, 22)
  page1[26] = 16
  lacing1.copy(page1, 27)
  pkt2.copy(page1, 43)
  setupPacket.copy(page1, 93)
  page1.writeUInt32LE(computeOggCrc(page1), 22)

  const rebuilt = Buffer.concat([page0, page1, oggBuf.subarray(pages[2].off)])
  assert.equal(parseOggPages(rebuilt, 3)[2].off, 0xefa)
  return rebuilt
}

function corruptHeader512(oggBuf) {
  const out = Buffer.from(oggBuf)
  for (let i = 0; i < 0x200; i++) {
    out[i] ^= (0xa5 + (i * 17)) & 0xff
  }
  return out
}

function scan(includeVoice) {
  const args = ['scan', 'imopara3', game, jsonPath]
  if (includeVoice) args.push('--include-voice')
  run(worker, args)
  return JSON.parse(fs.readFileSync(jsonPath, 'utf8')).Tracks
}

function extractTrack(track) {
  fs.writeFileSync(jsonPath, JSON.stringify(track))
  return JSON.parse(run(worker, ['extract', jsonPath, outDir]))
}

function verifyFfmpegDecode(filePath) {
  run('ffmpeg', ['-v', 'error', '-i', filePath, '-f', 'null', '-'])
}

try {
  fs.mkdirSync(path.join(game, 'res', 's', 'm'), { recursive: true })
  fs.mkdirSync(path.join(game, 'res', 's', 'e'), { recursive: true })
  fs.mkdirSync(path.join(game, 'res', 's', 'v'), { recursive: true })
  fs.mkdirSync(path.join(game, 'other'), { recursive: true })
  fs.mkdirSync(outDir, { recursive: true })

  const m01Std = rebuildCommentHeader50(makeStandardOgg(440, 22))
  const m18Std = rebuildCommentHeader50(makeStandardOgg(554.37, 10.11))
  const m02Std = makeStandardOgg(659.25, 22)
  assert.notEqual(parseOggPages(m02Std, 3)[2].off, 0xefa)

  const m01Enc = corruptHeader512(m01Std)
  const m18Enc = corruptHeader512(m18Std)
  const m02Enc = corruptHeader512(m02Std)

  const corruptEnc = Buffer.from(m01Enc)
  corruptEnc[0xefa + 22] ^= 0xff

  fs.writeFileSync(path.join(game, 'res', 's', 'm', 'm01.ogg'), m01Enc)
  fs.writeFileSync(path.join(game, 'res', 's', 'm', 'm18.ogg'), m18Enc)
  fs.writeFileSync(path.join(game, 'res', 's', 'm', 'm02.ogg'), m02Enc)
  fs.writeFileSync(path.join(game, 'res', 's', 'm', 'corrupt.ogg'), corruptEnc)

  makeWav(path.join(game, 'res', 's', 'e', 'se_long.wav'), 330, 20)
  makeWav(path.join(game, 'res', 's', 'e', 'se_short.wav'), 880, 1)
  makeWav(path.join(game, 'res', 's', 'e', 'song_fx.wav'), 660, 1)

  fs.writeFileSync(path.join(game, 'res', 's', 'v', 'v001.v'), makeStandardOgg(523.25, 1))
  fs.writeFileSync(path.join(game, 'res', 's', 'v', 'not_audio.v'), 'plain text not audio')
  fs.writeFileSync(path.join(game, 'other', 'shader.v'), 'plain text outside res/s/v')

  // 2. Scan WITHOUT --include-voice
  const bgmOnly = scan(false)
  const moonstoneBgm = bgmOnly.filter(t => t.Container === 'MOONSTONE_OGG')
  assert.deepEqual(moonstoneBgm.map(t => t.FileName).sort(), ['m01.ogg', 'm02.ogg', 'm18.ogg'])
  for (const t of moonstoneBgm) {
    assert.equal(t.Kind, 0)
  }
  const byName = new Map(bgmOnly.map(t => [t.FileName, t]))
  assert.ok(Math.abs(byName.get('m01.ogg').DurationSeconds - 22.0) < 0.2)
  assert.ok(Math.abs(byName.get('m02.ogg').DurationSeconds - 22.0) < 0.2)
  assert.ok(Math.abs(byName.get('m18.ogg').DurationSeconds - 10.11) < 0.2)
  assert.equal(byName.get('corrupt.ogg').Kind, 0)
  assert.equal(byName.get('corrupt.ogg').Container, 'OGG')
  assert.equal(byName.get('corrupt.ogg').DurationSeconds, 0)
  for (const excluded of ['se_long.wav', 'se_short.wav', 'song_fx.wav', 'v001.v', 'not_audio.v', 'shader.v']) {
    assert.equal(byName.has(excluded), false)
  }

  // 3. Scan WITH --include-voice
  const allTracks = scan(true)
  const allByName = new Map(allTracks.map(t => [t.FileName, t]))
  assert.equal(allByName.get('m01.ogg').Kind, 0)
  assert.equal(allByName.get('m01.ogg').Container, 'MOONSTONE_OGG')
  assert.equal(allByName.get('m02.ogg').Kind, 0)
  assert.equal(allByName.get('m02.ogg').Container, 'MOONSTONE_OGG')
  assert.equal(allByName.get('m18.ogg').Kind, 0)
  assert.equal(allByName.get('m18.ogg').Container, 'MOONSTONE_OGG')
  assert.equal(allByName.get('v001.v').Kind, 1)
  assert.equal(allByName.get('v001.v').Container, 'OGG')
  assert.equal(allByName.get('se_long.wav').Kind, 2)
  assert.equal(allByName.get('se_short.wav').Kind, 2)
  assert.equal(allByName.get('song_fx.wav').Kind, 2)
  assert.equal(allByName.has('not_audio.v'), false)
  assert.equal(allByName.has('shader.v'), false)

  // 4. Extraction checks
  const extM01 = extractTrack(allByName.get('m01.ogg'))
  assert.equal(extM01.ext, '.ogg')
  assert.equal(extM01.mime, 'audio/ogg')
  assert.equal(fs.readFileSync(extM01.path).subarray(0, 4).toString('ascii'), 'OggS')
  verifyFfmpegDecode(extM01.path)

  const extM02 = extractTrack(allByName.get('m02.ogg'))
  assert.equal(extM02.ext, '.ogg')
  assert.equal(extM02.mime, 'audio/ogg')
  assert.equal(fs.readFileSync(extM02.path).subarray(0, 4).toString('ascii'), 'OggS')
  verifyFfmpegDecode(extM02.path)

  const extM18 = extractTrack(allByName.get('m18.ogg'))
  assert.equal(extM18.ext, '.wav')
  assert.equal(extM18.mime, 'audio/wav')
  const wavBuf = fs.readFileSync(extM18.path)
  assert.equal(wavBuf.subarray(0, 4).toString('ascii'), 'RIFF')
  assert.equal(wavBuf.subarray(8, 12).toString('ascii'), 'WAVE')
  const wavByteRate = wavBuf.readUInt32LE(28)
  const wavDataSize = wavBuf.readUInt32LE(40)
  const wavDuration = wavDataSize / wavByteRate
  assert.ok(Math.abs(wavDuration - 10.11) < 0.2)
  verifyFfmpegDecode(extM18.path)

  const extV001 = extractTrack(allByName.get('v001.v'))
  assert.equal(extV001.ext, '.ogg')
  assert.equal(extV001.mime, 'audio/ogg')
  assert.equal(fs.readFileSync(extV001.path).subarray(0, 4).toString('ascii'), 'OggS')
  verifyFfmpegDecode(extV001.path)

  // Fallback extraction check: legacy cached track with Container === 'OGG'
  const legacyM18 = { ...allByName.get('m18.ogg'), Id: 'legacy00000000000001', Container: 'OGG' }
  const extLegacy = extractTrack(legacyM18)
  assert.equal(extLegacy.ext, '.wav')
  assert.equal(extLegacy.mime, 'audio/wav')
  const legacyWav = fs.readFileSync(extLegacy.path)
  assert.equal(legacyWav.subarray(0, 4).toString('ascii'), 'RIFF')
  assert.equal(legacyWav.subarray(8, 12).toString('ascii'), 'WAVE')
  verifyFfmpegDecode(extLegacy.path)

  console.log('OK: Moonstone OGG recovery (0xEFA fast path + fallback scan), directory classification, .v voice, short-track PCM WAV, and legacy fallback passed')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
