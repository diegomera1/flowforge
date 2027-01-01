import { QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/ibm-plex-sans'
import '@fontsource/ibm-plex-mono/400.css'
import './style.css'
import App from './App'
import { cache } from './client'

const root = document.getElementById('root')
if (root)
  createRoot(root).render(
    <QueryClientProvider client={cache}>
      <App />
    </QueryClientProvider>,
  )
