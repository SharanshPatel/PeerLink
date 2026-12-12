import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { WireframeApp } from './components/WireframeApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WireframeApp />
  </StrictMode>
);
