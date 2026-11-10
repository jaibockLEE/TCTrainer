// Copies the on-device text reader (Tesseract.js, Apache-2.0) into app/public/ocr/<version>/ so the Camera tool never loads
// code from a CDN and works offline once used. Run by hand to upgrade (then update OCR_VERSION in app/src/lib/ocr/reader.ts
// and delete the old folder):
//   node app/scripts/vendor-ocr.mjs
// It is not an app dependency on purpose: the npm packages are ~30 MB, the app needs ~6 MB of them, fetched only by people
// who open the Camera tool (the files are kept out of the service worker's precache, see vite.config.ts).
//
// Files: tesseract.esm.min.js (the page library), worker.min.js (the Web Worker), the LSTM core in two builds (with and
// without SIMD; the page picks one, lib/ocr/reader.ts) as .js + .wasm, and the Traditional Chinese model (best_int).
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const TESSERACT = '7.0.0'
const CORE = '7.0.0'
const LANG_DATA = '1.0.0' // @tesseract.js-data/chi_tra

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), `../public/ocr/${TESSERACT}`)
const tmp = mkdtempSync(join(tmpdir(), 'tct-ocr-'))
const shell = process.platform === 'win32'
const unpack = (spec) => {
  const file = execFileSync('npm', ['pack', spec, '--silent'], { cwd: tmp, shell }).toString().trim().split(/\r?\n/).pop()
  const name = spec.replace(/[@/]/g, '_')
  mkdirSync(join(tmp, name))
  // Relative paths: GNU tar (Git for Windows) reads "C:..." as a remote host.
  execFileSync('tar', ['-xzf', file, '-C', name], { cwd: tmp, shell })
  return join(tmp, name, 'package')
}
try {
  const lib = unpack(`tesseract.js@${TESSERACT}`)
  const core = unpack(`tesseract.js-core@${CORE}`)
  const lang = unpack(`@tesseract.js-data/chi_tra@${LANG_DATA}`)
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  const copy = (from, name) => copyFileSync(from, join(OUT, name))
  copy(join(lib, 'dist/tesseract.esm.min.js'), 'tesseract.esm.min.js')
  copy(join(lib, 'dist/worker.min.js'), 'worker.min.js')
  for (const f of ['tesseract-core-simd-lstm.js', 'tesseract-core-simd-lstm.wasm', 'tesseract-core-lstm.js', 'tesseract-core-lstm.wasm']) copy(join(core, f), f)
  copy(join(lang, '4.0.0_best_int/chi_tra.traineddata.gz'), 'chi_tra.traineddata.gz')
  copy(join(lib, 'LICENSE.md'), 'LICENSE-tesseract.js.txt')
  copy(join(core, 'LICENSE'), 'LICENSE-tesseract.js-core.txt')
  writeFileSync(join(OUT, 'README.md'), [
    `# On-device text reader (vendored by app/scripts/vendor-ocr.mjs)`,
    '',
    `- tesseract.js ${TESSERACT} (Apache-2.0, LICENSE-tesseract.js.txt): tesseract.esm.min.js, worker.min.js`,
    `- tesseract.js-core ${CORE} (Apache-2.0, LICENSE-tesseract.js-core.txt; Tesseract OCR by Google and contributors): tesseract-core-*.js/.wasm`,
    `- @tesseract.js-data/chi_tra ${LANG_DATA} (Tesseract tessdata_best int model, Apache-2.0): chi_tra.traineddata.gz`,
    '',
    'Unmodified copies. Loaded only by the Camera tool (app/src/lib/ocr/reader.ts).',
    '',
  ].join('\n'))
  console.log(`vendored into ${OUT}:`)
  for (const f of ['tesseract.esm.min.js', 'worker.min.js', 'tesseract-core-simd-lstm.wasm', 'tesseract-core-lstm.wasm', 'chi_tra.traineddata.gz']) console.log(`  ${f} ${readFileSync(join(OUT, f)).length} bytes`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
