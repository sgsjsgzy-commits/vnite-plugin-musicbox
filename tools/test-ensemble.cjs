// Run after a Release build. Only Node and ffmpeg are required.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { execFileSync: run } = require('node:child_process')
const worker = path.resolve(__dirname, '../worker/bin/Release/net8.0-windows/MusicBoxWorker.exe')
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'arc-test-'))
const game = path.join(dir, 'game')
const result = path.join(dir, 'scan.json')
fs.mkdirSync(game)
function scan(data) {
  fs.writeFileSync(path.join(game, 'Bgm.arc'), data)
  run(worker, ['scan', 'test', game, result])
  return JSON.parse(fs.readFileSync(result, 'utf8')).Tracks
}
try {
  const tones = [440, 880].map(freq => run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
    'sine=frequency=' + freq + ':duration=1', '-c:a', 'libvorbis', '-f', 'ogg', '-']))
  for (const suffix of ['', '.OGG']) {
    const index = Buffer.alloc(16 + 22 * 21)
    index.set([1, 0, 0, 0, 79, 71, 71, 0])
    index.writeUInt32LE(22, 8)
    let offset = index.length
    const payloads = Array.from({ length: 22 }, (_, i) => {
      const p = 16 + i * 21
      const data = tones[i % 2]
      index.write('bgm' + String(i).padStart(2, '0') + suffix, p)
      index.writeUInt32LE(data.length, p + 13)
      index.writeUInt32LE(offset, p + 17)
      offset += data.length
      return data
    })
    const arc = Buffer.concat([index, ...payloads])
    const tracks = scan(arc)
    assert.equal(tracks.length, 22)
    for (const [i, track] of tracks.entries()) {
      assert.equal(track.Container, 'ENSEMBLE_OGG')
      assert.match(track.FileName, /^bgm\d{2}\.ogg$/i)
      fs.writeFileSync(result, JSON.stringify(track))
      const out = JSON.parse(run(worker, ['extract', result, dir]))
      assert.ok(fs.readFileSync(out.path).equals(payloads[i]))
    }
    for (const pos of [4, 33, 16 + 21 + 13, index.length]) {
      const damaged = Buffer.from(arc)
      damaged.writeUInt32LE(0xffffffff, pos)
      assert.equal(scan(damaged).length, 0)
    }
    assert.equal(scan(arc.subarray(0, -1)).length, 0)
  }
  console.log('OK: 2 x 22 tracks, byte-exact extraction and 10 malformed inputs')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
