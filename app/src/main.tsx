import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { startBooks } from './lib/books'
import { startInvites } from './lib/invite'
import { startPwa } from './lib/pwa'

// A group invite link (#join=CODE) is read and removed from the address bar before anything renders.
startInvites()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

startPwa()
startBooks()

// Ask the browser not to evict our data (matters most on iOS).
navigator.storage?.persist?.().catch(() => {})
