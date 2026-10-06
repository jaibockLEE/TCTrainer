import { useEffect, useState } from 'react'
import { chineseVoices, speakText } from '../lib/audio'
import { db } from '../lib/db'
import { CALIBRATION_RECORDINGS, loadVoiceProfile, resetVoiceProfile } from '../lib/tones/analyze'
import type { Strictness } from '../lib/tones/classify'
import { updateSettings, useSettings, type Reading as ReadingMode } from '../lib/settings'
import { Reading } from './Reading'

export function SettingsView() {
  const s = useSettings()
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(chineseVoices())
  const [calibration, setCalibration] = useState(() => loadVoiceProfile()?.recordings ?? 0)

  useEffect(() => {
    if (!('speechSynthesis' in window)) return
    const update = () => setVoices(chineseVoices())
    speechSynthesis.addEventListener('voiceschanged', update)
    return () => speechSynthesis.removeEventListener('voiceschanged', update)
  }, [])

  const exportData = async () => {
    const data = { cards: await db.cards.toArray(), reviews: await db.reviews.toArray(), settings: s }
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `tctrainer-progress-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const resetProgress = async () => {
    if (!confirm('Delete all your progress on this device? This cannot be undone.')) return
    await db.cards.clear()
    await db.reviews.clear()
    location.reload()
  }

  return (
    <section className="settings panel">
      <h2>Settings</h2>

      <fieldset>
        <legend>Pronunciation guide</legend>
        {(['pinyin', 'zhuyin', 'both'] as ReadingMode[]).map((r) => (
          <label key={r} className="radio">
            <input type="radio" name="reading" checked={s.reading === r} onChange={() => updateSettings({ reading: r })} />
            {r === 'both' ? 'Pinyin + Zhuyin' : r === 'zhuyin' ? 'Zhuyin (ㄅㄆㄇ)' : 'Pinyin'}
          </label>
        ))}
        <label className="radio">
          <input type="checkbox" checked={s.toneColors} onChange={(e) => updateSettings({ toneColors: e.target.checked })} />
          Colour syllables by tone
        </label>
        <div className="sample">
          <span lang="zh-TW">媽麻馬罵嗎</span>
          <Reading pinyin="mā má mǎ mà ma" />
        </div>
      </fieldset>

      <fieldset>
        <legend>Daily study</legend>
        <label className="row">
          New words per day
          <input
            type="number" min={0} max={100} value={s.newPerDay}
            onChange={(e) => updateSettings({ newPerDay: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
          />
        </label>
        <label className="radio">
          <input type="checkbox" checked={s.autoplay} onChange={(e) => updateSettings({ autoplay: e.target.checked })} />
          Play audio when the answer is shown
        </label>
      </fieldset>

      <fieldset>
        <legend>Voice</legend>
        {voices.length ? (
          <label className="row">
            <select value={s.voiceURI ?? ''} onChange={(e) => updateSettings({ voiceURI: e.target.value || null })}>
              <option value="">Automatic (prefers Taiwan)</option>
              {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
            </select>
            <button className="secondary" onClick={() => speakText('你好，歡迎來臺灣。')}>Test</button>
          </label>
        ) : (
          <p className="note">No Chinese voice found on this device. Words with recorded audio will still play.</p>
        )}
      </fieldset>

      <fieldset>
        <legend>Tone checking (Speaking)</legend>
        {([
          ['relaxed', 'Relaxed', 'Accepts tones that are close'],
          ['normal', 'Normal', 'Recommended'],
          ['strict', 'Strict', 'Only clear, accurate tones pass'],
        ] as [Strictness, string, string][]).map(([value, label, help]) => (
          <label key={value} className="radio">
            <input type="radio" name="strictness" checked={s.toneStrictness === value} onChange={() => updateSettings({ toneStrictness: value })} />
            {label} <small className="muted">{help}</small>
          </label>
        ))}
        <p className="note">
          {calibration >= CALIBRATION_RECORDINGS
            ? `Tuned to your voice from ${calibration} recordings.`
            : `Learning your voice: ${calibration}/${CALIBRATION_RECORDINGS} recordings so far.`}
          {' '}If someone else uses this device, reset it so the tone check learns their voice.
        </p>
        <button className="secondary" disabled={!calibration} onClick={() => { resetVoiceProfile(); setCalibration(0) }}>
          Reset voice calibration
        </button>
      </fieldset>

      <fieldset>
        <legend>Your data</legend>
        <p className="note">Progress is saved on this device only. Accounts and syncing come in a later version.</p>
        <p className="note small">Version {__BUILD_ID__}</p>
        <div className="buttons">
          <button className="secondary" onClick={exportData}>Download a backup</button>
          <button className="danger" onClick={resetProgress}>Reset progress</button>
        </div>
      </fieldset>
    </section>
  )
}
