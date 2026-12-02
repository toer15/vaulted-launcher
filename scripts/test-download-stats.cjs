/**
 * Live download telemetry is user-facing: it must always show a real amount
 * (MB or GB), a rate derived from bytes transferred, and an ETA derived from
 * that rate. Keep the formatting behavior pinned independently of React.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { buildSync } = require('esbuild')

const outfile = path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), 'vaulted-download-stats-')),
  'downloadSize.cjs',
)
buildSync({
  entryPoints: [path.join(__dirname, '..', 'src', 'lib', 'downloadSize.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile,
})
const download = require(outfile)

assert.equal(download.formatDataAmount(0), '0 B')
assert.equal(download.formatDataAmount(650 * 1024 ** 2), '650 MB')
assert.equal(download.formatDataAmount(1.42 * 1024 ** 3), '1.42 GB')
assert.equal(download.formatDownloadSize(6.59 * 1024 ** 3), '6.59 GB')
assert.equal(
  download.formatTransferProgress(1.25 * 1024 ** 3, 6.59 * 1024 ** 3),
  '1.25 GB / 6.59 GB',
)
assert.equal(
  download.formatTransferProgress(512 * 1024 ** 2, 6.59 * 1024 ** 3),
  '512 MB / 6.59 GB',
)
assert.equal(download.formatSpeed(35.5 * 1024 ** 2), '35.5 MB/s')
assert.equal(download.formatSpeed(700 * 1024), '700 KB/s')
assert.equal(download.formatEtaClock(252), '4m 12s left')
assert.equal(download.formatEtaClock(3723), '1h 02m 03s left')
assert.equal(download.formatEtaClock(0.5), 'Almost done')
assert.equal(download.formatEtaMinutes(252), '5 min left')

fs.rmSync(path.dirname(outfile), { recursive: true, force: true })
console.log('download stats passed: MB/GB progress, live MB/s and second-accurate ETA')
