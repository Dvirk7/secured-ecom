import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

// Admin authentication is deliberately page-lifetime only: a full refresh signs out.
if (window.location.pathname.startsWith('/admin')) {
  sessionStorage.removeItem('admin-session-token');
  localStorage.removeItem('token');
}
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
