import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, HashRouter } from 'react-router-dom'

// The static preview (no server) routes on the hash so it works from any static host.
const Router = import.meta.env.VITE_STATIC === '1' ? HashRouter : BrowserRouter
import App from './App'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Router>
      <App />
    </Router>
  </React.StrictMode>,
)
