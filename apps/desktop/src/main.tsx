import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Boundary, PageFailed } from './hud/boundary.tsx';
import { onAPhone } from './phone/on-a-phone.ts';
import { startFailed, startStage } from './start/start.ts';
import './styles.css';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 5000 } } });

/** The Rent portal (docs/RENT.md): a client's chat at the office's address — no office around it, and fine on a phone. */
const portal = /^\/(rent\/?$|r\/[A-Za-z0-9.-]+$)/.test(window.location.pathname);
/**
 * The office as a chat (docs/CHAT-VIEW.md): the same office and its windows, without the 3D room. On a phone the office is
 * always that, laid out for a phone (docs/PHONE.md): the 3D room is never loaded there.
 */
const phone = onAPhone();
const chat = phone || /^\/chat\/?$/.test(window.location.pathname);
/** A website's chat (docs/EMBED.md): in a frame on that website, or at its own address. Nothing of the office around it. */
const embed = /^\/embed\/[A-Za-z0-9_-]{8,80}\/?$/.test(window.location.pathname);
/** A one-time link to a vault value an owner asked an employee for (docs/VAULT.md): a page of its own, fine on a phone. */
const reveal = /^\/reveal\/?$/.test(window.location.pathname);

// The app is here: what is shown meanwhile (index.html, docs/START.md) says so.
startStage('connect');

if (reveal) {
  void import('./reveal/RevealPage.tsx').then(({ RevealPage }) =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <RevealPage />
      </StrictMode>,
    ),
  );
} else if (embed) {
  void import('./embed/EmbedChat.tsx').then(({ EmbedChat }) =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <EmbedChat />
      </StrictMode>,
    ),
  );
} else if (portal) {
  void import('./rent/RentPortal.tsx').then(({ RentPortal }) =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <Boundary fallback={(error, again) => <PageFailed error={error} again={again} />}>
          <RentPortal />
        </Boundary>
      </StrictMode>,
    ),
  );
} else if (chat) {
  void import('./chat/ChatOffice.tsx').then(({ ChatOffice }) =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <Boundary fallback={(error, again) => <PageFailed error={error} again={again} />}>
          <QueryClientProvider client={queryClient}>
            <ChatOffice phone={phone} />
          </QueryClientProvider>
        </Boundary>
      </StrictMode>,
    ),
  ).catch(startFailed);
} else
  // (Loaded only for the office itself: the portal does not need the 3D room and what comes with it.)
  void import('./App.tsx').then(({ App }) =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <Boundary fallback={(error, again) => <PageFailed error={error} again={again} />}>
          <QueryClientProvider client={queryClient}>
            <App />
          </QueryClientProvider>
        </Boundary>
      </StrictMode>,
    ),
  ).catch(startFailed);
