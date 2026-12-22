/**
 * Is this page on a phone? By what the browser says it is, or — a phone whose browser claims to be a desktop one — by
 * a small screen steered by touch. Tablets and computers are not, however narrow their window.
 */
export function onAPhone(): boolean {
  if (/\bMobi|\biPhone\b|\biPod\b|Windows Phone|Opera Mini/i.test(navigator.userAgent)) return true;
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  return coarse && Math.min(screen.width, screen.height) < 600;
}
