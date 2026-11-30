let sdk: typeof import('@tma.js/sdk') | undefined;

type BackButton = { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
type Telegram = {
  initData?: string; initDataUnsafe?: { start_param?: string }; colorScheme?: 'light' | 'dark';
  ready(): void; expand(): void; requestFullscreen?: () => void; BackButton?: BackButton;
  onEvent(event: string, cb: () => void): void; offEvent(event: string, cb: () => void): void;
  requestWriteAccess?(cb: (status: boolean) => void): void; openTelegramLink?(url: string): void;
  setHeaderColor?(value: string): void; setBackgroundColor?(value: string): void; setBottomBarColor?(value: string): void;
  safeAreaInset?: { top: number; bottom: number }; contentSafeAreaInset?: { top: number; bottom: number };
};
const tg = () => (window as Window & { Telegram?: { WebApp?: Telegram } }).Telegram?.WebApp;
export function initData() {
  const native = tg()?.initData;
  if (native) return native;
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  return params.get('tgWebAppData') ?? new URLSearchParams(location.search).get('tgWebAppData') ?? '';
}
export function setupTelegram() {
  const native = tg();
  if (!initData()) return () => {};
  native?.ready();
  void import('@tma.js/sdk').then(bridge => {
    bridge.init();
    bridge.miniApp.ready.ifAvailable();
    sdk = bridge;
  }).catch(() => {});
  native?.expand();
  const viewport = () => {
    const root = document.documentElement;
    const safe = native?.safeAreaInset;
    const content = native?.contentSafeAreaInset;
    root.style.setProperty('--tg-safe-top', `${Math.max(safe?.top ?? 0, (content?.top ?? 0) + (safe?.top ?? 0))}px`);
    root.style.setProperty('--tg-safe-bottom', `${Math.max(safe?.bottom ?? 0, content?.bottom ?? 0)}px`);
  };
  for (const event of ['viewportChanged', 'safeAreaChanged', 'contentSafeAreaChanged']) native?.onEvent(event, viewport);
  viewport();
  return () => { for (const event of ['viewportChanged', 'safeAreaChanged', 'contentSafeAreaChanged']) native?.offEvent(event, viewport); };
}
export function tap(style: 'light' | 'medium' = 'light') {
  if (!initData() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  try { sdk?.hapticFeedback.impactOccurred.ifAvailable(style); } catch { /* Browser mode. */ }
}
export function celebrate() {
  if (!initData() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  try { sdk?.hapticFeedback.notificationOccurred.ifAvailable('success'); } catch { /* Browser mode. */ }
}
export function systemTheme() {
  return (initData() ? tg()?.colorScheme : undefined) ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}
export function subscribeTheme(cb: () => void) {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', cb);
  tg()?.onEvent('themeChanged', cb);
  return () => { media.removeEventListener('change', cb); tg()?.offEvent('themeChanged', cb); };
}
export function setChromeTheme(theme: 'light' | 'dark') {
  if (!initData()) return;
  const color = theme === 'dark' ? '#1b1723' : '#faf8fc';
  try { tg()?.setHeaderColor?.(color); tg()?.setBackgroundColor?.(color); tg()?.setBottomBarColor?.(color); } catch { /* Older Telegram versions. */ }
}
export function telegramLink(username: string) {
  const url = `https://t.me/${encodeURIComponent(username)}`;
  if (initData() && tg()?.openTelegramLink) tg()?.openTelegramLink?.(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}
export function requestPermission() {
  return new Promise<boolean>(resolve => {
    if (!initData() || !tg()?.requestWriteAccess) { resolve(false); return; }
    tg()?.requestWriteAccess?.(resolve);
  });
}
const backHandlers: (() => void)[] = [];
const runBack = () => backHandlers.at(-1)?.();
export function backButton(cb: (() => void) | undefined) {
  const back = initData() ? tg()?.BackButton : undefined;
  if (!back || !cb) return () => {};
  if (!backHandlers.length) { back.onClick(runBack); back.show(); }
  const handler = () => cb();
  backHandlers.push(handler);
  return () => {
    const index = backHandlers.indexOf(handler);
    if (index !== -1) backHandlers.splice(index, 1);
    if (!backHandlers.length) { back.offClick(runBack); back.hide(); }
  };
}
export function launchSection() {
  const launch = new URLSearchParams(location.hash.replace(/^#/, ''));
  return tg()?.initDataUnsafe?.start_param || launch.get('tgWebAppStartParam') || new URLSearchParams(location.search).get('tgWebAppStartParam') || new URLSearchParams(location.search).get('section') || '';
}
