import { useState } from 'react'
import { isIos } from '../lib/platform'
import { useSettings } from '../lib/settings'
import { tr } from '../lib/i18n'
import { recognitionSupported } from '../lib/voice'
import { clearSpeechDenied, enableWordCheck, useSpeechDenied, wordCheckView } from '../lib/wordCheck'

/**
 * Says whether the words are being checked, and when they are not (but the browser could) offers
 * a one-tap "Turn on word checking". Shown on the speaking screens (Speak, SpeakLine).
 */
export function WordCheckNotice({ quietIfUnsupported = false }: { quietIfUnsupported?: boolean } = {}) {
  const { voiceWordCheck } = useSettings()
  const error = useSpeechDenied()
  const [justEnabled, setJustEnabled] = useState(false)
  const view = wordCheckView({ supported: recognitionSupported(), setting: voiceWordCheck, error, ios: isIos(), justEnabled })
  if (!view.text || (quietIfUnsupported && view.kind === 'unsupported')) return null
  return (
    <div className="wc-notice">
      <p className="note small wc-text" role="status">{view.text}</p>
      {view.kind === 'off' && (
        <button type="button" className="secondary wc-enable" onClick={() => { enableWordCheck(); setJustEnabled(true) }}>
          {tr('Turn on word checking', '開啟檢查字詞')}
        </button>
      )}
      {view.kind === 'denied' && (
        <button type="button" className="link wc-retry" onClick={() => { clearSpeechDenied(); setJustEnabled(false) }}>
          {tr('Try word checking again', '再試一次檢查字詞')}
        </button>
      )}
    </div>
  )
}
