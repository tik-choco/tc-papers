import { render } from 'preact'
import { App } from './app'
import './index.css'
import { startPapersBackupPublisher } from './lib/papersBackupPublisher'
import { takeVaultLink } from './lib/vault/link'

const initialVaultCode = takeVaultLink()
render(<App initialVaultCode={initialVaultCode} />, document.getElementById('app')!)
document.getElementById('startup')?.remove()

// Mirror every review change into tc-storage's drive (encrypted, debounced).
startPapersBackupPublisher()
