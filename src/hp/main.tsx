import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './hp.css';
import { LandingPage } from './LandingPage';

const rootEl = document.getElementById('hp-root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <LandingPage />
    </StrictMode>,
  );
}
