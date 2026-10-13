import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { startBooks } from './lib/books'
import { startPwa } from './lib/pwa'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

startPwa()
startBooks()

// Ask the browser not to evict our data (matters most on iOS).
navigator.storage?.persist?.().catch(() => {})
