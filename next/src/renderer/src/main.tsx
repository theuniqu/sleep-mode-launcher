import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/base.css'
import './styles/v2.css'
import './styles/v3.css'
import './styles/v4.css'
import './styles/v5.css'
import './styles/festive.css'
import './styles/next.css'
import { App } from './App'

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
