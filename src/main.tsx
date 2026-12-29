import { CSPProvider } from '@base-ui/react/csp-provider'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '@/app/App'
import { watchInstall } from '@/app/settings/install'
import { startUpdates } from '@/app/update/update'
import './index.css'

const root = createRoot(document.getElementById('root')!)

// A meta security policy cannot forbid framing, so a framed page shows nothing to click.
if (window.top !== window.self) {
  root.render(<p className="p-4">FutureLab doesn't run inside another page.</p>)
} else {
  watchInstall()
  root.render(
    <StrictMode>
      <CSPProvider disableStyleElements>
        <App />
      </CSPProvider>
    </StrictMode>,
  )
  startUpdates()
}
