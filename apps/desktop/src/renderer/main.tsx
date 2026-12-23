import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { MAC } from './shortcuts.ts';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
document.documentElement.classList.toggle('mac', MAC);
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
