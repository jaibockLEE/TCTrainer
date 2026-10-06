// Dev-only harness: runs the tone checker over every model clip of each voice
// and reports accuracy against the expected tones. Open /tools/tune.html in
// `npm run dev`; results are also left on window.tuneResult.
import { analyzeSamples, decodeTo16k } from '../src/lib/tones/analyze'
import { classifyTones, expectedSyllables, shapeOf, syllableContour } from '../src/lib/tones/classify'
import { segmentSyllables } from '../src/lib/tones/segment'
import { cleanPitch, medianSemitones, trackPitch } from '../src/lib/tones/pitch'
import { STUDY_WORDS } from '../src/lib/vocab'

const VOICES: Record<string, string> = {
  HsiaoChen: '/audio',
  HsiaoYu: '/tools/voices/zh-TW-HsiaoYuNeural',
  YunJhe: '/tools/voices/zh-TW-YunJheNeural',
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1] }

async function run() {
  const params = new URLSearchParams(location.search)
  const only = params.get('voice')
  const book = params.get('book')
  const report: Record<string, unknown> = {}
  for (const [voice, dir] of Object.entries(VOICES)) {
    if (only && voice !== only) continue
    const clips: { id: string; pinyin: string; samples: Float32Array }[] = []
    for (const w of STUDY_WORDS.filter((x) => !book || x.book === Number(book))) {
      try { clips.push({ id: w.id, pinyin: w.pinyin, samples: await decodeTo16k(`${dir}/${w.id}.mp3`) }) } catch { /* missing */ }
    }
    // The voice's mid pitch: the median over all its clips, as the app does for a learner.
    const refs = clips.map((c) => medianSemitones(cleanPitch(trackPitch(c.samples)))).filter((r): r is number => r !== null)
    const ref = median(refs)
    // Pass 2: judge every syllable with the voice's mid pitch known, as for a calibrated learner.
    let graded = 0, right = 0, failed = 0
    const confusion: Record<string, number> = {}
    const errors: string[] = []
    for (const c of clips) {
      const r = analyzeSamples(c.samples, c.pinyin, { ref, shiftRange: 2, strictness: 'normal' })
      if (!r) { failed++; errors.push(`${c.id} ${c.pinyin}: no analysis`); continue }
      for (const s of r.syllables) {
        if (s.correct === null) continue
        graded++
        if (s.correct) right++
        else errors.push(`${c.id} ${c.pinyin} [${s.text}] expected ${s.expected} heard ${s.heard} shape ${s.shape?.map((v) => v.toFixed(1)).join(',')}`)
        const k = `${s.expected}->${s.correct ? s.expected : s.heard}`
        confusion[k] = (confusion[k] ?? 0) + 1
      }
    }
    // Average shapes per expected tone (for tuning templates).
    const sums: Record<string, { n: number; v: number[] }> = {}
    for (const c of clips) {
      const r = analyzeSamples(c.samples, c.pinyin, { ref, shiftRange: 0 })
      const exp = expectedSyllables(c.pinyin)
      r?.syllables.forEach((s, i) => {
        if (!s.shape || exp[i].tone === 5) return
        const t = `${exp[i].tone}${i === exp.length - 1 ? 'F' : 'M'}`
        sums[t] ??= { n: 0, v: [0, 0, 0, 0, 0] }
        sums[t].n++
        s.shape.forEach((v, j) => (sums[t].v[j] += v))
      })
    }
    const meanShapes = Object.fromEntries(Object.entries(sums).sort().map(([t, s]) => [t, { n: s.n, mean: s.v.map((v) => +(v / s.n).toFixed(2)) }]))
    // Accept rate for the right tone vs. false-accept rate for each wrong tone, per strictness.
    // Pitch is tracked once per clip; only the tone matching is repeated.
    const prepared = clips.map((c) => {
      const exp = expectedSyllables(c.pinyin)
      const frames = cleanPitch(trackPitch(c.samples))
      const segs = segmentSyllables(frames, exp.map((e) => (e.tone === 5 ? 0.6 : 1)))
      return { exp, shapes: segs ? segs.map((sg) => shapeOf(syllableContour(frames, sg, ref))) : null }
    })
    const strictnessReport: Record<string, string> = {}
    for (const slopeWeight of [1, 2, 3]) {
      for (const margin of [0, 0.5, 1, 1.5, 2.5]) {
        let ok = 0, n = 0, falseOk = 0, wrongN = 0
        const opts = { shiftRange: 2, margin, slopeWeight }
        for (const { exp, shapes } of prepared) {
          if (!shapes) continue
          const r = classifyTones(shapes, exp, opts)
          r.syllables.forEach((s, i) => {
            if (s.correct === null) return
            n++; if (s.correct) ok++
            for (const t of [1, 2, 3, 4] as const) {
              if (t === exp[i].tone) continue
              const wrong = exp.map((e, j) => (j === i ? { ...e, tone: t } : e))
              wrongN++; if (classifyTones(shapes, wrong, opts).syllables[i].correct) falseOk++
            }
          })
        }
        strictnessReport[`slope ${slopeWeight} margin ${margin}`] = `accept ${(ok / n).toFixed(3)}  false-accept ${(falseOk / wrongN).toFixed(3)}`
      }
    }
    report[voice] = { strictness: strictnessReport, clips: clips.length, ref: +ref.toFixed(2), graded, accuracy: +(right / graded).toFixed(3), failed, confusion, meanShapes, errors }
  }
  ;(window as unknown as { tuneResult: unknown }).tuneResult = report
  document.getElementById('out')!.textContent = JSON.stringify(report, null, 1)
}
run()
