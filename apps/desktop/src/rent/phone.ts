import { phonePage } from '../phone/page.ts';

/**
 * The Rent portal on a phone (the owner, 2026-11-20: "the Rent portal must work from a mobile phone, optimised for
 * it"): an app of its own on the home screen (`/rent/manifest.webmanifest`, the icons in `public/rent/`), opened at the
 * portal, sized to what can be seen above the keyboard (`rent.css`).
 */
export function phoneReady(office: string): () => void {
  return phonePage({ title: office ? `${office} Rent` : 'Rent portal', manifest: '/rent/manifest.webmanifest', icons: '/rent/icon', vars: 'rp' });
}
