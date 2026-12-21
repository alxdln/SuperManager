import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { trySafeAppReload } from './utils/lazyWithRetry';

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  trySafeAppReload();
});

createRoot(document.getElementById('root')!).render(<App />);
