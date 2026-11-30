import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronDown, CircleHelp, Compass, Heart, MapPin, MessageCircle, Moon, MoreHorizontal, Send, Sun, UserRound, UsersRound } from 'lucide-react';
import { io, type Socket } from 'socket.io-client';
import brand from '../../../config/brand.json';
import { api, ApiError, errorMessage } from './api';
import Discover, { FriendForm, MatchScreen, PersonDetail, SafetyForm, type Matched } from './discover';
import { Filters } from './preferences';
import { messages } from './locales';
import { initData, launchSection, setChromeTheme, setupTelegram, subscribeTheme, systemTheme, tap } from './telegram';
import { Avatar, Brand, Empty, Feedback, IconButton, Sheet, Skeleton, Splash } from './ui';
import type { Card, DevUser, Me, Message, Section, Summary, Tab, Tag, Theme } from './types';

const ProfileForm = lazy(() => import('./profile-form').then(module => ({ default: module.ProfileForm })));
const ProfileSettings = lazy(() => import('./profile').then(module => ({ default: module.ProfileSettings })));
const Profile = lazy(() => import('./profile'));
const Relations = lazy(() => import('./relations'));
const ChatList = lazy(() => import('./chats').then(module => ({ default: module.ChatList })));
const ChatRoom = lazy(() => import('./chats').then(module => ({ default: module.ChatRoom })));
const Admin = lazy(() => import('./admin'));
const More = lazy(() => import('./more'));

const navigation = [
  { id: 'discover', icon: Compass }, { id: 'friends', icon: UsersRound },
  { id: 'likes', icon: Heart }, { id: 'chats', icon: MessageCircle }, { id: 'profile', icon: UserRound }, { id: 'more', icon: MoreHorizontal },
] as const;
const allowedTabs = navigation.map(v => v.id);
const devAccounts: [DevUser, string][] = [['sasha', 'Саша'], ['alina', 'Алина'], ['new', 'Новая анкета'], ['moderator', 'Модератор']];
const depth = launchSection();
const adminPage = location.pathname === '/admin';
const initialTab: Tab = depth.startsWith('chat_') ? 'chats' : depth.startsWith('friends_') ? 'friends'
  : ['notifications', 'support'].includes(depth) ? 'profile' : allowedTabs.includes(depth as Tab) ? depth as Tab : 'discover';
const chatStart = /^chat_[a-f0-9-]{36}$/i.test(depth) ? depth.slice(5) : '';
const profileSection = /^(notifications|support)$/.test(depth) ? depth as Section : null;
type Phase = 'loading' | 'entry' | 'ready' | 'error' | 'deleted';
type Overlay =
  | { kind: 'details' | 'preview' | 'friend' | 'block' | 'report'; profile: Card; messageIds?: string[]; friendshipOnly?: boolean }
  | { kind: 'filter' | 'dev' }
  | { kind: 'settings'; section: Section }
  | { kind: 'match'; profile: Card; conversation: string };

function Navigation({ tab, set, summary, locale, mobile = false }: { tab: Tab; set: (next: Tab) => void; summary: Summary; locale: string; mobile?: boolean }) {
  const copy = messages(locale);
  const counts: Partial<Record<Tab, number>> = { friends: summary.incoming, likes: summary.likes, chats: summary.unread };
  return <nav className={mobile ? 'tabbar' : 'sidebar-nav'} aria-label={mobile ? copy.navigation.mobile : copy.navigation.desktop}>
    {navigation.map(({ id, icon: Icon }) => <button type="button" className={tab === id ? 'active' : ''} key={id}
      aria-current={tab === id ? 'page' : undefined} onClick={() => set(id)}>
      {tab === id && <motion.span className="tab-active" layoutId={mobile ? 'mobile-active' : 'desktop-active'} transition={{ type: 'spring', stiffness: 500, damping: 37 }} />}
      <span className="nav-icon"><Icon size={21} strokeWidth={tab === id ? 2.2 : 1.85} />{Boolean(counts[id]) && mobile && <span className="count-badge">{Math.min(counts[id]!, 99)}</span>}</span>
      <span className="nav-label">{copy.tabs[id]}</span>{Boolean(counts[id]) && !mobile && <motion.span key={counts[id]} initial={{ scale: .8 }} animate={{ scale: 1 }} className="count-badge">{Math.min(counts[id]!, 99)}</motion.span>}
    </button>)}
  </nav>;
}

export default function App() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [me, setMe] = useState<Me>();
  const [tags, setTags] = useState<Tag[]>([]);
  const [local, setLocal] = useState(false);
  const [botUsername, setBotUsername] = useState<string>(import.meta.env.VITE_BOT_USERNAME ?? '');
  const [test, setTest] = useState(false);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [visited, setVisited] = useState(() => new Set<Tab>([initialTab]));
  const [cid, setCid] = useState(chatStart);
  const [editing, setEditing] = useState(false);
  const [overlay, setOverlay] = useState<Overlay | null>(profileSection ? { kind: 'settings', section: profileSection } : null);
  const [summary, setSummary] = useState<Summary>({ unread: 0, incoming: 0, likes: 0 });
  const [socket, setSocket] = useState<Socket | null>(null);
  const [version, setVersion] = useState(0);
  const [feedVersion, setFeedVersion] = useState(0);
  const [osTheme, setOsTheme] = useState(systemTheme);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const main = useRef<HTMLDivElement>(null);
  const booting = useRef(false);
  const scroll = useRef<Partial<Record<Tab, number>>>({});
  const tabRef = useRef(tab);
  tabRef.current = tab;

  const notice = useCallback((text: string) => {
    setMessage(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(''), 3600);
  }, []);
  useEffect(() => {
    const onInvalid = (event: Event) => {
      const field = event.target;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
      event.preventDefault();
      if (field.form?.querySelector('input:invalid, textarea:invalid') !== field) return;
      field.focus();
      const validity = field.validity;
      const hint = validity.valueMissing ? 'Заполни выделенное поле'
        : validity.tooShort ? `Введи не меньше ${field.minLength} символов`
          : validity.tooLong ? `Введи не больше ${field.maxLength} символов`
            : 'Проверь значение выделенного поля';
      notice(hint);
    };
    document.addEventListener('invalid', onInvalid, true);
    return () => document.removeEventListener('invalid', onInvalid, true);
  }, [notice]);
  const refreshed = useCallback(() => { setVersion(v => v + 1); }, []);
  const closeOverlay = useCallback(() => setOverlay(null), []);
  useEffect(() => setupTelegram(), []);
  useEffect(() => subscribeTheme(() => setOsTheme(systemTheme())), []);
  useEffect(() => {
    const viewport = window.visualViewport;
    const resize = () => document.documentElement.style.setProperty('--visual-height', `${viewport?.height ?? window.innerHeight}px`);
    viewport?.addEventListener('resize', resize);
    resize();
    return () => viewport?.removeEventListener('resize', resize);
  }, []);
  const theme = me?.settings?.theme && me.settings.theme !== 'system' ? me.settings.theme : osTheme;
  useEffect(() => {
    document.title = `${brand.name} — ${brand.tagline}`;
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.setProperty('--brand-primary', brand.primaryColor);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'dark' ? '#1b1723' : '#f9f7fc');
    setChromeTheme(theme);
  }, [theme]);
  function go(next: Tab) {
    if (tabRef.current === next) return;
    scroll.current[tabRef.current] = window.scrollY;
    tap();
    setVisited(p => new Set([...p, next])); setTab(next);
    requestAnimationFrame(() => window.scrollTo(0, scroll.current[next] ?? 0));
  }
  function openChat(id: string) { go('chats'); setCid(id); setOverlay(null); }
  const closeChat = useCallback(() => setCid(''), []);
  const matched: Matched = useCallback((profile, conversation) => { setOverlay({ kind: 'match', profile, conversation }); refreshed(); }, [refreshed]);

  async function boot(devUser?: DevUser, allowAuto = true) {
    if (booting.current) return;
    booting.current = true; setPhase('loading'); setError('');
    try {
      const raw = initData();
      const authHash = raw && new URLSearchParams(raw).get('hash');
      const previouslySigned = authHash && sessionStorage.getItem('closer:signed') === authHash;
      const legal = await api<{ localAuth: boolean; botUsername: string | null }>('/legal');
      setLocal(legal.localAuth);
      if (legal.botUsername && /^[A-Za-z0-9_]{5,32}$/.test(legal.botUsername)) setBotUsername(legal.botUsername);
      let login = devUser;
      let current: Me | undefined;
      if (raw && !previouslySigned) {
        await api('/auth', 'POST', { initData: raw });
        if (authHash) sessionStorage.setItem('closer:signed', authHash);
      } else if (login) {
        await api('/auth', 'POST', { devUser: login });
      }
      try { current = await api<Me>('/me'); } catch (e) { if (!(e instanceof ApiError && e.status === 401)) throw e; }
      if (!current && legal.localAuth && !raw && allowAuto && import.meta.env.DEV && import.meta.env.VITE_CLOSER_PREVIEW === 'true') {
        login = 'sasha';
        await api('/auth', 'POST', { devUser: login });
        current = await api<Me>('/me');
      }
      if (!current && raw && previouslySigned) throw new Error('Сессия истекла. Закрой и снова открой приложение из Telegram.');
      if (!current) { setMe(undefined); setPhase('entry'); return; }
      setTest(legal.localAuth && !raw && current.test);
      const catalog = await api<Tag[]>('/interests');
      setMe(current); setTags(catalog); setPhase('ready'); refreshed();
    } catch (e) {
      setError(e instanceof Error && !(e instanceof ApiError) ? e.message : errorMessage(e)); setPhase('error');
    } finally { booting.current = false; }
  }
  useEffect(() => { void boot(); }, []);
  useEffect(() => {
    if (!me?.id || phase !== 'ready') return;
    const connection = io({ transports: ['websocket', 'polling'] });
    setSocket(connection);
    const remoteMatch = async (value: { peerId: string; conversationId: string }) => {
      try { matched(await api<Card>(`/profiles/${value.peerId}`), value.conversationId); }
      catch { refreshed(); }
    };
    const delivered = (value: Message) => {
      if (value.senderId !== me.id && !value.deletedAt) {
        void api(`/chats/${value.conversationId}/receipt`, 'PATCH', { messageId: value.id, read: false }).catch(() => {});
      }
    };
    const visibility = ({ peerId }: { peerId: string }) => {
      setFeedVersion(v => v + 1);
      setOverlay(value => value && 'profile' in value && value.profile.id === peerId ? null : value);
      refreshed();
    };
    connection.on('connect', refreshed).on('refresh', refreshed).on('match', remoteMatch).on('message', delivered).on('visibility', visibility);
    const fallback = setInterval(() => { if (!connection.connected && document.visibilityState === 'visible') refreshed(); }, 18000);
    return () => { clearInterval(fallback); connection.disconnect(); setSocket(null); };
  }, [me?.id, phase, matched, refreshed]);
  useEffect(() => {
    if (!me?.id || phase !== 'ready') return;
    let active = true;
    const timer = setTimeout(() => {
      void api<Summary>('/summary').then(value => { if (active) setSummary(value); }).catch(() => {});
      if (version > 1) void api<Me>('/me').then(value => { if (active) setMe(value); }).catch(() => {});
    }, 100);
    return () => { active = false; clearTimeout(timer); };
  }, [phase, me?.id, version]);

  async function changeTheme() {
    if (!me) return;
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    try { setMe({ ...me, settings: await api('/settings', 'PATCH', { theme: next }) }); }
    catch (e) { notice(errorMessage(e)); }
  }
  async function like(profile: Card) {
    try {
      const result = await api<{ matched: boolean; conversationId?: string }>(`/profiles/${profile.id}/reaction`, 'POST', { action: 'like' });
      setFeedVersion(v => v + 1);
      if (result.matched && result.conversationId) matched(profile, result.conversationId);
      else { closeOverlay(); notice(result.conversationId ? 'У вас уже есть взаимная симпатия' : 'Симпатия отправлена'); }
    } catch (e) { notice(errorMessage(e)); }
  }
  function switchLocal(user: DevUser) {
    setOverlay(null); setCid(''); setEditing(false); setTab('discover'); setVisited(new Set(['discover']));
    setFeedVersion(v => v + 1); setSummary({ unread: 0, incoming: 0, likes: 0 }); void boot(user);
  }
  function deleteLocal() {
    if (me) {
      for (const key of Object.keys(localStorage)) if (key.startsWith(`closer:draft:${me.id}:`)) localStorage.removeItem(key);
    }
    setOverlay(null); setMe(undefined); setCid(''); setPhase('deleted');
  }
  const filter = () => setOverlay({ kind: 'filter' });
  const details = (profile: Card, friendshipOnly = false) => setOverlay({ kind: 'details', profile, friendshipOnly });
  const friend = (profile: Card) => setOverlay({ kind: 'friend', profile });
  const settings = (section: Section) => setOverlay({ kind: 'settings', section });
  const safety = (kind: 'report' | 'block', profile: Card, messageIds?: string[]) => setOverlay({ kind, profile, messageIds });
  const themedButton = <IconButton icon={theme === 'dark' ? Sun : Moon} label={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'} onClick={changeTheme} />;

  if (phase === 'loading' || phase === 'error') return <><Splash error={phase === 'error' ? error : undefined} retry={() => boot(undefined, false)} /><Feedback message={message} /></>;
  if (phase === 'entry' || phase === 'deleted' || !me) return <main className="entry">
    <Brand /><div className="entry-content"><Empty icon={phase === 'deleted' ? Heart : Send} title={phase === 'deleted' ? 'Аккаунт удалён' : 'Открой Closer из Telegram'}
      description={phase === 'deleted' ? 'Чтобы снова создать анкету, открой Mini App через бота.' : 'Запусти бота и нажми «Открыть приложение», чтобы войти.'}
      action={phase !== 'deleted' && botUsername ? <a className="primary" href={`https://t.me/${botUsername}`}>Открыть бота</a> : undefined} />
      {local && <div className="surface local-entry"><b>Локальная разработка</b><p>Тестовые учётные записи</p><div className="chip-set">{devAccounts.map(([id, name]) => <button key={id} className="chip" onClick={() => void boot(id)}>{name}</button>)}</div></div>}
    </div></main>;
  if (adminPage) return <Suspense fallback={<Splash />}><Admin me={me} notice={notice} changed={setMe} /><Feedback message={message} /></Suspense>;
  if (!me.profile || !me.username) return <>
    <Suspense fallback={<Splash />}><ProfileForm me={me} tags={tags} saved={setMe} notice={notice} retry={() => boot(undefined, false)} /></Suspense>
    <div className="local-shortcut">
      <button onClick={() => settings('support')}>Поддержка</button>
      {local && <button onClick={() => setOverlay({ kind: 'dev' })}>Тестовые аккаунты</button>}
      {me.role && <a href="/admin">Модерация</a>}
    </div>
    {overlay?.kind === 'settings' && <Suspense fallback={null}><ProfileSettings key={overlay.section} section={overlay.section} me={me} changed={setMe} close={closeOverlay} notice={notice} deleted={deleteLocal} /></Suspense>}
    {overlay?.kind === 'dev' && <Sheet title="Тестовые аккаунты" close={closeOverlay}><div className="chip-set">{devAccounts.map(([id, name]) => <button key={id} className="chip" onClick={() => switchLocal(id)}>{name}</button>)}</div></Sheet>}
    <Feedback message={message} />
  </>;

  return <div className={`app-shell ${tab === 'chats' && cid ? 'in-chat' : ''}`}>
    <aside className="sidebar">
      <button className="wordmark-button" type="button" onClick={() => go('discover')} aria-label="Closer — знакомства"><Brand /></button>
      <Navigation tab={tab} set={go} summary={summary} locale={me.locale} />
      <div className="sidebar-bottom">
        <button className="help-link" onClick={() => settings('support')}><CircleHelp size={19} />Помощь</button>
        <div className="sidebar-divider" />
        <button className="sidebar-account" onClick={() => local ? setOverlay({ kind: 'dev' }) : go('profile')}><Avatar profile={me.profile} size={43} /><span><b>{me.profile.firstName}</b><small>{test ? 'Тестовый аккаунт' : 'Мой профиль'}</small></span><ChevronDown size={16} /></button>
      </div>
    </aside>
    <div className="workspace" ref={main}>
      <header className="topbar">
        <div className="mobile-brand"><Brand slogan={false} /></div>
        <div className="topbar-location"><MapPin size={17} />{me.profile.city}</div>
        <div className="topbar-actions">
          {local && <button className="local-badge" onClick={() => setOverlay({ kind: 'dev' })}><span />Локальный режим</button>}
          {themedButton}
          <button className="top-avatar" aria-label="Мой профиль" onClick={() => go('profile')}><Avatar profile={me.profile} size={36} /></button>
        </div>
      </header>
      <main className="content">
        {[...visited].map(id => <div key={id} hidden={tab !== id} className="tab-pane">
          <Suspense fallback={<Skeleton />}>
            <motion.div key={id} initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .18 }}>
              {id === 'discover' && <Discover me={me} notice={notice} matched={matched} details={details} friend={friend} filters={filter} changed={setMe} version={feedVersion} test={test} />}
              {(id === 'friends' || id === 'likes') && <Relations kind={id} start={id === 'friends' && depth === 'friends_incoming' ? 'incoming' : undefined} version={version + feedVersion} notice={notice} details={profile => details(profile, id === 'friends')} friend={friend} matched={matched} openChat={openChat} goDiscover={() => go('discover')} test={test} />}
              {id === 'chats' && <><div hidden={!!cid}><ChatList socket={socket} version={version} notice={notice} open={openChat} discover={() => go('discover')} /></div>
                {cid && <ChatRoom key={cid} cid={cid} active={tab === 'chats'} me={me} socket={socket} version={version} notice={notice} close={closeChat} safety={safety} refreshed={refreshed} />}</>}
              {id === 'more' && <More me={me} section={settings} />}
              {id === 'profile' && (editing ? <ProfileForm me={me} tags={tags} saved={value => { setMe(value); setEditing(false); notice('Анкета обновлена'); }} notice={notice} close={() => setEditing(false)} retry={() => boot(undefined, false)} /> : <Profile me={me} edit={() => setEditing(true)} preview={profile => setOverlay({ kind: 'preview', profile })} filter={filter} section={settings} test={test} />)}
            </motion.div>
          </Suspense>
        </div>)}
      </main>
    </div>
    <Navigation mobile tab={tab} set={go} summary={summary} locale={me.locale} />
    <Suspense fallback={null}>
      {overlay?.kind === 'filter' && <Filters value={me.preferences} tags={tags} close={closeOverlay} saved={value => { setMe({ ...me, preferences: value }); setFeedVersion(v => v + 1); }} notice={notice} />}
      {overlay?.kind === 'settings' && <ProfileSettings key={overlay.section} section={overlay.section} me={me} changed={setMe} close={closeOverlay} notice={notice} deleted={deleteLocal} />}
      {(overlay?.kind === 'details' || overlay?.kind === 'preview') && <PersonDetail key={overlay.profile.id} profile={overlay.profile} close={closeOverlay} test={overlay.profile.test}
        friend={overlay.kind === 'details' ? () => friend(overlay.profile) : undefined} report={overlay.kind === 'details' ? () => safety('report', overlay.profile) : undefined}
        block={overlay.kind === 'details' ? () => safety('block', overlay.profile) : undefined} like={overlay.kind === 'details' && !overlay.friendshipOnly ? () => like(overlay.profile) : undefined} />}
      {overlay?.kind === 'friend' && <FriendForm profile={overlay.profile} close={closeOverlay} notice={notice} sent={refreshed} />}
      {(overlay?.kind === 'report' || overlay?.kind === 'block') && <SafetyForm profile={overlay.profile} mode={overlay.kind} messageIds={overlay.messageIds} close={closeOverlay} notice={notice} finished={() => { if (overlay.kind === 'block') { setCid(''); setFeedVersion(v => v + 1); refreshed(); } }} />}
      {overlay?.kind === 'match' && <MatchScreen own={me.profile} peer={overlay.profile} close={closeOverlay} chat={() => openChat(overlay.conversation)} />}
      {overlay?.kind === 'dev' && <Sheet title="Локальный режим" close={closeOverlay}><div className="form-stack"><p>Тестовые аккаунты для проверки знакомств и диалогов.</p><div className="chip-set">{devAccounts.map(([id, name]) => <button key={id} className="chip" onClick={() => switchLocal(id)}>{name}</button>)}</div>
        <a className="secondary" href="/admin">Панель модерации</a></div></Sheet>}
    </Suspense>
    <Feedback message={message} />
  </div>;
}
