import { formatBytes, removeBook, saveBook, useBooks, type BookStatus } from '../lib/books'

function statusText(b: BookStatus): string {
  if (b.progress !== undefined) return `Saving… ${Math.floor(b.progress * 100)}%`
  if (b.have === b.total) return 'Saved for offline use'
  if (b.saved && b.have > 0) return `Partly saved (${Math.floor((b.have / b.total) * 100)}%)`
  return 'Online only'
}

/** Compact control on its own row under a book's header in the lesson list (not inside the <summary>: a button there is a nested interactive control). */
export function OfflineChip({ book }: { book: number }) {
  const { books } = useBooks()
  const b = books.find((x) => x.book === book)
  if (!b) return null

  if (b.progress !== undefined) {
    return (
      <span className="offline-chip busy" role="img" aria-label={`Saving Book ${book}: ${Math.floor(b.progress * 100)}%`}>
        <span className="chip-bar"><span style={{ width: `${b.progress * 100}%` }} /></span>
        {Math.floor(b.progress * 100)}%
      </span>
    )
  }
  if (b.have === b.total) return <span className="offline-chip done" title="Audio and stroke data saved on this device">✓ Offline</span>
  return (
    <button type="button" className="offline-chip" onClick={() => saveBook(book)} aria-label={`${b.saved && b.have > 0 ? 'Finish saving' : 'Save offline'}, Book ${book}, ${formatBytes(b.bytes)}`} title="Save this book's audio and stroke data for offline use">
      <span aria-hidden="true">⬇</span> {b.saved && b.have > 0 ? 'Finish saving' : 'Save offline'} <small>{formatBytes(b.bytes)}</small>
    </button>
  )
}

/** Full list for Settings: save or remove each book. */
export function OfflineBooksSettings() {
  const { ready, books, usedBytes } = useBooks()
  if (!ready) return null
  if (!books.length) return <p className="note">Offline books aren't available in this browser.</p>

  return (
    <>
      <p className="note">
        Save the books you're studying to hear audio and practice writing without internet. Books you don't save still
        work when you're online.
      </p>
      <ul className="offline-books">
        {books.map((b) => (
          <li key={b.book}>
            <div className="offline-book-text">
              <strong>Book {b.book}</strong>
              <small>{b.words} words · {formatBytes(b.bytes)} · {statusText(b)}</small>
              {b.progress !== undefined && <span className="chip-bar wide"><span style={{ width: `${b.progress * 100}%` }} /></span>}
              {b.error && <small className="error-text">{b.error} Try again when you're online.</small>}
            </div>
            {b.progress !== undefined ? null : b.have === b.total || (b.saved && b.have > 0 && !b.error) ? (
              <button className="secondary small-btn" onClick={() => removeBook(b.book)}>Remove</button>
            ) : (
              <button className="primary small-btn" onClick={() => saveBook(b.book)}>{b.saved && b.have > 0 ? 'Finish' : 'Save'}</button>
            )}
          </li>
        ))}
      </ul>
      <p className="note small">Saved books use about {formatBytes(usedBytes)} on this device.</p>
    </>
  )
}
