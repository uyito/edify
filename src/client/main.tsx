import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DialRoot } from 'dialkit';
import 'dialkit/styles.css';
import { App } from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    {/* DialKit tuning panel: development only, never rendered in production builds. */}
    {import.meta.env.DEV && <DialRoot position="bottom-right" theme="dark" />}
  </StrictMode>,
);
