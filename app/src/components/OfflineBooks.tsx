import { formatBytes, removeBook, saveBook, useBooks, type BookStatus } from '../lib/books'
import { tr } from '../lib/i18n'
import { SYSTEM } from '../lib/l10n/system'

function statusText(b: BookStatus): string {
  if (b.progress !== undefined) return tr(`Saving… ${Math.floor(b.progress * 100)}%`, `儲存中… ${Math.floor(b.progress * 100)}%`)
  if (b.have === b.total) return tr('Saved for offline use', '已存好，可離線使用')
  if (b.saved && b.have > 0) return tr(`Partly saved (${Math.floor((b.have / b.total) * 100)}%)`, `已存一部分（${Math.floor((b.have / b.total) * 100)}%）`)
  return tr('Online only', '只能連線使用')
}

/** Compact control on its own row under a book's header in the lesson list (not inside the <summary>: a button there is a nested interactive control). */
export function OfflineChip({ book }: { book: number }) {
  const { books } = useBooks()
  const b = books.find((x) => x.book === book)
  if (!b) return null

  if (b.progress !== undefined) {
    return (
      <span className="offline-chip busy" role="img" aria-label={tr(`Saving Book ${book}: ${Math.floor(b.progress * 100)}%`, `正在儲存第 ${book} 冊：${Math.floor(b.progress * 100)}%`)}>
        <span className="chip-bar"><span style={{ width: `${b.progress * 100}%` }} /></span>
        {Math.floor(b.progress * 100)}%
      </span>
    )
  }
  if (b.have === b.total) return <span className="offline-chip done" title={tr('Audio and stroke data saved on this device', '聲音和筆畫資料已存在這台裝置上')}>{tr('✓ Offline', '✓ 可離線')}</span>
  const finish = b.saved && b.have > 0
  const action = finish ? tr('Finish saving', '完成儲存') : tr('Save offline', '離線儲存')
  return (
    <button type="button" className="offline-chip" onClick={() => saveBook(book)} aria-label={tr(`${action}, Book ${book}, ${formatBytes(b.bytes)}`, `${action}，第 ${book} 冊，${formatBytes(b.bytes)}`)} title={tr("Save this book's audio and stroke data for offline use", '儲存這本書的聲音和筆畫資料，離線也能用')}>
      <span aria-hidden="true">⬇</span> {action} <small>{formatBytes(b.bytes)}</small>
    </button>
  )
}

/** Full list for Settings: save or remove each book. */
export function OfflineBooksSettings() {
  const { ready, books, usedBytes } = useBooks()
  if (!ready) return null
  if (!books.length) return <p className="note">{tr("Offline books aren't available in this browser.", '這個瀏覽器無法使用離線課本。')}</p>

  return (
    <>
      <p className="note">
        {tr("Save the books you're studying to hear audio and practice writing without internet. Books you don't save still work when you're online.", '儲存你正在學的課本，沒有網路也能聽聲音、練習寫字。沒有儲存的課本，連上網路時一樣可以用。')}
      </p>
      <ul className="offline-books">
        {books.map((b) => (
          <li key={b.book}>
            <div className="offline-book-text">
              <strong>{SYSTEM.book(b.book)}</strong>
              <small>{tr(`${b.words} words`, `${b.words} 個字`)} · {formatBytes(b.bytes)} · {statusText(b)}</small>
              {b.progress !== undefined && <span className="chip-bar wide"><span style={{ width: `${b.progress * 100}%` }} /></span>}
              {b.error && <small className="error-text">{b.error} {tr("Try again when you're online.", '連上網路後再試一次。')}</small>}
            </div>
            {b.progress !== undefined ? null : b.have === b.total || (b.saved && b.have > 0 && !b.error) ? (
              <button className="secondary small-btn" onClick={() => removeBook(b.book)}>{tr('Remove', '移除')}</button>
            ) : (
              <button className="primary small-btn" onClick={() => saveBook(b.book)}>{b.saved && b.have > 0 ? tr('Finish', '完成') : tr('Save', '儲存')}</button>
            )}
          </li>
        ))}
      </ul>
      <p className="note small">{tr(`Saved books use about ${formatBytes(usedBytes)} on this device.`, `已儲存的課本在這台裝置上大約佔 ${formatBytes(usedBytes)}。`)}</p>
    </>
  )
}
