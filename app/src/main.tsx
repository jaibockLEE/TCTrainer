import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { htmlLang } from './lib/i18n'
import { startBooks } from './lib/books'
import { startAdminInvites } from './lib/adminInvite'
import { startInvites } from './lib/invite'
import { startPwa } from './lib/pwa'
import { startSyncTracking } from './lib/sync'

// The interface language (Settings -> Display) is chosen when the app starts.
document.documentElement.lang = htmlLang()

// A one-time admin invite (#admin-invite=TOKEN) and a group invite link (#join=CODE) are read and removed from the address
// bar before anything renders (the admin one first: it leaves any other fragment parameters in place).
startAdminInvites()
startInvites()
// Remember local changes for upload even while signed out (they sync after the next sign-in).
startSyncTracking()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

startPwa()
startBooks()

// Ask the browser not to evict our data (matters most on iOS).
navigator.storage?.persist?.().catch(() => {})
