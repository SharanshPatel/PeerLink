import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/globals.css';
import { ThemeProvider } from './providers/theme-provider';
import { PeerLinkApp } from './components/PeerLinkApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <PeerLinkApp />
    </ThemeProvider>
  </StrictMode>
);
