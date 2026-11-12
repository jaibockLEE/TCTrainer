import { useState } from 'react'
import { checkForUpdates, type UpdateCheck } from '../lib/pwa'
import { Changelog } from './Changelog'
import { Credits } from './Credits'

const MESSAGES: Record<UpdateCheck, string> = {
  latest: 'You have the latest version.',
  ready: 'A new version was found. Updating now.',
  downloading: 'A new version was found. Updating now.',
  offline: 'You are offline. Try again when you are connected.',
  unavailable: 'Updates are checked automatically each time you open the app.',
}

/** The About box on Settings -> Help and about: version, Check for updates, the What's new list and the credits. */
export function AboutSection() {
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<UpdateCheck | null>(null)
  const check = async () => {
    setChecking(true)
    setResult(await checkForUpdates())
    setChecking(false)
  }
  return (
    <>
      <p className="note small">Version {__BUILD_ID__}</p>
      <div className="about-update">
        <button type="button" className="secondary small-btn" onClick={check} disabled={checking}>{checking ? 'Checking…' : 'Check for updates'}</button>
        <p className="note small" role="status" aria-live="polite">{result ? MESSAGES[result] : ''}</p>
      </div>
      <Changelog />
      <Credits />
    </>
  )
}
