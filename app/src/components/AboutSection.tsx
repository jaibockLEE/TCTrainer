import { useState } from 'react'
import { L, tr } from '../lib/i18n'
import { SYSTEM } from '../lib/l10n/system'
import { checkForUpdates, type UpdateCheck } from '../lib/pwa'
import { Changelog } from './Changelog'

const MESSAGES: Record<UpdateCheck, string> = L({
  latest: 'You have the latest version.',
  ready: 'A new version was found. Updating now.',
  downloading: 'A new version was found. Updating now.',
  offline: 'You are offline. Try again when you are connected.',
  unavailable: 'Updates are checked automatically each time you open the app.',
}, {
  latest: '你用的是最新版本。',
  ready: '找到新版本了，正在更新。',
  downloading: '找到新版本了，正在更新。',
  offline: '你目前離線。連上網路後再試一次。',
  unavailable: '每次打開 App 時都會自動檢查更新。',
})

/** The About box on Settings -> Help and about: version, Check for updates, and the What's new list. */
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
      <p className="note small">{tr('Version', '版本')} {__BUILD_ID__}</p>
      <div className="about-update">
        <button type="button" className="secondary small-btn" onClick={check} disabled={checking}>{checking ? tr('Checking…', '檢查中…') : SYSTEM.checkForUpdates}</button>
        <p className="note small" role="status" aria-live="polite">{result ? MESSAGES[result] : ''}</p>
      </div>
      <Changelog />
    </>
  )
}
