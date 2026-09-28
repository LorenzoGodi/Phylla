import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import '@xyflow/react/dist/style.css';
import './theme.css';
import './styles.css';
import App from './App';
import { installPageZoomGuard } from './pageZoom';

registerSW({ immediate: true, onRegisterError: () => undefined });
const removePageZoomGuard = installPageZoomGuard();
import.meta.hot?.dispose(removePageZoomGuard);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
