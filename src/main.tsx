import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { TaskProvider } from './task';
import './styles.css';

// The draft job opens /?auto-cards in a headless browser only to draw cards (src/autoCards.ts); no app, no stored project.
if (new URLSearchParams(location.search).has('auto-cards')) void import('./autoCards').then((m) => m.expose());
else
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <TaskProvider>
        <App />
      </TaskProvider>
    </StrictMode>,
  );
