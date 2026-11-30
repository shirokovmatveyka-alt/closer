import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import {
  ArrowRight, ChevronLeft, ChevronRight, CircleHelp, Compass, Heart, MapPin, MessageCircle, MoreHorizontal,
  RotateCcw, SlidersHorizontal, Sparkles, UserRoundPlus, UsersRound, X,
} from 'lucide-react';
import { dailyQuestions, greetings, reasons } from '../../../config/catalog';
import { api, errorMessage } from './api';
import { messages } from './locales';
import { Avatar, Empty, Heading, IconButton, Sheet, Skeleton, Toggle } from './ui';
import { celebrate, tap } from './telegram';
import type { Card, Me } from './types';

export type Notice = (text: string) => void;
export type Matched = (profile: Card, conversationId: string) => void;
export type PersonAction = (profile: Card) => void;
type Mode = 'all' | 'shared' | 'friends';
type Reaction = 'like' | 'pass';

export function Gallery({ profile, details, count = true, test = false }: { profile: Card; details?: () => void; count?: boolean; test?: boolean }) {
  const [index, setIndex] = useState(0);
  const [broken, setBroken] = useState<string>();
  const photo = profile.photos[Math.min(index, profile.photos.length - 1)];
  const change = (move: number) => { tap(); setIndex(i => (i + move + profile.photos.length) % profile.photos.length); };
  return <>
    {photo && broken !== photo.id ? <img className="hero-photo" key={photo.id} draggable={false} onError={() => setBroken(photo.id)} src={photo.url} alt={`Фото ${profile.firstName}`} /> : <div className="hero-placeholder"><Heart size={90} strokeWidth={.75} /></div>}
    <div className="hero-overlay" />
    {details && <motion.button className="hero-hit" type="button" tabIndex={-1} aria-hidden="true" onTap={details} />}
    {count && profile.photos.length > 0 && <div className="photo-progress">{profile.photos.map((v, i) => <i className={i === index ? 'current' : ''} key={v.id} />)}</div>}
    {profile.photos.length > 1 && <div className="photo-zones">
      <button type="button" onClick={() => change(-1)} aria-label="Предыдущее фото"><ChevronLeft /></button>
      <button type="button" onClick={() => change(1)} aria-label="Следующее фото"><ChevronRight /></button>
    </div>}
    <div className="hero-topline">
      {profile.recentlyActive && <span className="online-badge"><i />Недавно онлайн</span>}
      {test && <span className="test-badge">Тестовая анкета</span>}
    </div>
    <div className="hero-person">
      <div><h2>{profile.firstName}, {profile.age}</h2><p><MapPin size={17} /> {profile.city}</p></div>
      {details && <IconButton icon={MoreHorizontal} label="Открыть анкету" onClick={details} className="hero-details" />}
    </div>
  </>;
}

function SwipeCard({ profile, react, details, test, busy, onlyFriends }: { profile: Card; react: (kind: Reaction) => Promise<boolean>; details: () => void; test: boolean; busy: boolean; onlyFriends: boolean }) {
  const x = useMotionValue(0);
  const angle = useTransform(x, [-200, 0, 200], [-10, 0, 10]);
  const like = useTransform(x, [20, 120], [0, 1]);
  const pass = useTransform(x, [-120, -20], [1, 0]);
  const reduced = useReducedMotion();
  return <motion.div className="hero-card" style={{ x, rotate: reduced ? 0 : angle }} drag={busy ? false : 'x'} dragConstraints={{ left: 0, right: 0 }} dragElastic={.76} dragMomentum={false}
    initial={{ opacity: 0, scale: reduced ? 1 : .985 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, transition: { duration: .12 } }} transition={{ type: 'spring', stiffness: 360, damping: 31 }}
    onDragEnd={async (_, info) => {
      const value = info.offset.x;
      if (Math.abs(value) < 90 && (Math.abs(value) < 36 || Math.abs(info.velocity.x) < 420)) return;
      const applied = await react(value > 0 ? 'like' : 'pass');
      if (!applied) void animate(x, 0, { type: 'spring' });
    }}>
    <Gallery profile={profile} details={details} test={test} />
    <motion.span style={{ opacity: like }} className="swipe-stamp stamp-like">{onlyFriends ? "Дружба" : "Нравится"}</motion.span>
    <motion.span style={{ opacity: pass }} className="swipe-stamp stamp-pass">Пропустить</motion.span>
  </motion.div>;
}

export function PersonDetail({ profile, close, friend, report, block, like, test }: {
  profile: Card; close: () => void; friend?: () => void; report?: () => void; block?: () => void; like?: () => void; test?: boolean;
}) {
  return <Sheet title="Анкета" close={close}>
    <div className="hero-card detail-hero"><Gallery profile={profile} test={test} /></div>
    <div className="person-detail-content form-stack">
      <div className="chip-set">{profile.goals.map(goal => <span className="chip selected" key={goal}>{goal}</span>)}</div>
      {profile.bio && <div><h3>О себе</h3><p className="wrapped-text">{profile.bio}</p></div>}
      {profile.mood && <p>Настроение · {profile.mood}</p>}
      {profile.format && <p>Удобный формат · {profile.format}</p>}
      {profile.available && <p>Готов(а) пообщаться сейчас</p>}
      {profile.interests.length > 0 && <div><h3>Интересы</h3><div className="chip-set">{profile.interests.map(tag => <span className={`chip ${tag.common ? 'selected' : ''}`} key={tag.id}>{tag.emoji} {tag.label}</span>)}</div></div>}
      {profile.traits.length > 0 && <div className="chip-set">{profile.traits.map(trait => <span className="chip" key={trait}>{trait}</span>)}</div>}
      {(friend || like) && <div className="sheet-footer">{friend && <button className="secondary" onClick={friend}><UserRoundPlus size={18} />Предложить дружбу</button>}{like && <button className="primary" onClick={like}><Heart size={18} />Нравится</button>}</div>}
      {(report || block) && <div className="sheet-footer">{report && <button className="text-button" onClick={report}>Пожаловаться</button>}{block && <button className="text-button danger-text" onClick={block}>Заблокировать</button>}</div>}
    </div>
  </Sheet>;
}

export function FriendForm({ profile, close, notice, sent }: { profile: Card; close: () => void; notice: Notice; sent: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { await api(`/profiles/${profile.id}/friend`, 'POST', { greeting: text }); tap('medium'); sent(); close(); notice('Предложение дружбы отправлено'); }
    catch (e) { notice(errorMessage(e)); } finally { setBusy(false); }
  }
  return <Sheet title="Предложить дружбу" close={close}><form onSubmit={send} className="form-stack">
    <div className="person-line"><Avatar profile={profile} /><div><strong>{profile.firstName}</strong><small>{profile.city}</small></div></div>
    <label>Твоё приветствие<textarea rows={3} value={text} onChange={e => setText(e.target.value)} maxLength={240} required /></label>
    <div className="chip-set">{greetings.map(greeting => <button type="button" key={greeting} className="chip" onClick={() => setText(greeting)}>{greeting}</button>)}</div>
    <button className="primary" disabled={busy || !text.trim()}>Отправить предложение <ArrowRight size={17} /></button>
  </form></Sheet>;
}

export function SafetyForm({ profile, mode, close, notice, finished, messageIds = [] }: { profile: Card; mode: 'report' | 'block'; close: () => void; notice: Notice; finished: () => void; messageIds?: string[] }) {
  const [reason, setReason] = useState<string>(reasons[0]);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      if (mode === 'block') await api(`/profiles/${profile.id}/block`, 'PUT', { blocked: true });
      else await api(`/profiles/${profile.id}/report`, 'POST', { reason, details, messageIds });
      finished(); close(); notice(mode === 'block' ? 'Пользователь заблокирован' : 'Жалоба отправлена модераторам');
    } catch (e) { notice(errorMessage(e)); } finally { setBusy(false); }
  }
  return <Sheet title={mode === 'block' ? 'Заблокировать профиль' : 'Пожаловаться'} close={close}><form onSubmit={send} className="form-stack">
    {mode === 'block' ? <p>Анкета, диалог и контакты станут недоступны для вас обоих. Блокировку можно снять в настройках.</p> : <>
      <label>Причина<select value={reason} onChange={e => setReason(e.target.value)}>{reasons.map(r => <option key={r}>{r}</option>)}</select></label>
      <label>Подробности<textarea rows={4} maxLength={1500} value={details} onChange={e => setDetails(e.target.value)} /></label>
      {messageIds.length > 0 && <p>К жалобе будет приложено выбранное сообщение.</p>}
    </>}
    <button className={mode === 'block' ? 'danger' : 'primary'} disabled={busy}>{mode === 'block' ? 'Заблокировать' : 'Отправить жалобу'}</button>
  </form></Sheet>;
}

export function MatchScreen({ own, peer, chat, close }: { own: Card | null; peer: Card; chat: () => void; close: () => void }) {
  useEffect(celebrate, []);
  return <Sheet title="Взаимная симпатия" close={close} fullscreen><div className="match-screen">
    {[0, 1, 2, 3, 4, 5, 6, 7].map(i => <Heart key={i} className="match-particle" size={15 + (i % 3) * 7} style={{ '--i': i } as CSSProperties} />)}
    <div className="match-avatars">
      <motion.div initial={{ x: -34, rotate: -18, opacity: 0 }} animate={{ x: 0, rotate: -8, opacity: 1 }} transition={{ type: 'spring' }}><Avatar profile={own} size={111} /></motion.div>
      <span><Heart size={24} fill="currentColor" /></span>
      <motion.div initial={{ x: 34, rotate: 18, opacity: 0 }} animate={{ x: 0, rotate: 8, opacity: 1 }} transition={{ type: 'spring' }}><Avatar profile={peer} size={111} /></motion.div>
    </div>
    <h2>Это взаимно!</h2><p>Вы понравились друг другу. Первым сообщением может быть простое «привет».</p>
    <button className="primary" onClick={chat}><MessageCircle size={18} />Начать общение</button>
    <button className="text-button" onClick={close}>Продолжить знакомства</button>
  </div></Sheet>;
}

export default function Discover({ me, notice, matched, details, friend, filters, changed, version, test }: {
  me: Me; notice: Notice; matched: Matched; details: (profile: Card, friendshipOnly?: boolean) => void; friend: PersonAction; filters: () => void;
  changed: (value: Me) => void; version: number; test: boolean;
}) {
  const copy = messages(me.locale);
  const [mode, setMode] = useState<Mode>('all');
  const [list, setList] = useState<Card[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState(false);
  const [reload, setReload] = useState(0);
  const [questionOpen, setQuestionOpen] = useState(false);
  const [questionIndex, setQuestionIndex] = useState(Math.floor(Date.now() / 86400000) % dailyQuestions.length);
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const busyRef = useRef(false);
  const prefetch = useRef<Set<string>>(new Set());
  const current = list[0];
  const picks = list.slice(1).filter(v => v.interests.some(tag => tag.common)).slice(0, 2);
  const question = dailyQuestions[questionIndex];
  const onlyFriends = mode === 'friends' || me.preferences.friendsOnly;
  const common = current?.interests.filter(tag => tag.common).length ?? 0;
  const commonText = new Intl.PluralRules('ru').select(common);
  const commonLabel = commonText === 'one' ? 'общий интерес' : commonText === 'few' ? 'общих интереса' : 'общих интересов';

  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    void api<Card[]>(`/discover?mode=${mode}`).then(data => { if (active) setList(data); }, e => { if (active) setError(errorMessage(e)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [mode, version, reload]);

  useEffect(() => {
    for (const profile of list.slice(1, 3)) {
      const url = profile.photos[0]?.url;
      if (url && !prefetch.current.has(url)) { const image = new Image(); image.src = url; prefetch.current.add(url); }
    }
    if (prefetch.current.size > 40) prefetch.current.clear();
  }, [list]);

  async function react(action: Reaction) {
    if (!current || busyRef.current) return false;
    if (action === 'like' && onlyFriends) { friend(current); return false; }
    busyRef.current = true; setBusy(true); tap(action === 'like' ? 'medium' : 'light');
    try {
      const result = await api<{ matched: boolean; conversationId?: string }>(`/profiles/${current.id}/reaction`, 'POST', { action });
      setList(l => l.filter(p => p.id !== current.id));
      if (list.length <= 2) setReload(r => r + 1);
      if (action === 'pass') setUndo(true);
      if (result.matched && result.conversationId) matched(current, result.conversationId);
      else if (action === 'like') notice('Симпатия отправлена');
      return true;
    } catch (e) { notice(errorMessage(e)); return false; }
    finally { busyRef.current = false; setBusy(false); }
  }
  async function undoPass() {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await api('/discover/undo', 'POST'); setReload(r => r + 1); setUndo(false); }
    catch (e) { notice(errorMessage(e)); } finally { busyRef.current = false; setBusy(false); }
  }
  async function available(value: boolean) {
    if (availabilityBusy) return;
    setAvailabilityBusy(true);
    try { changed(await api<Me>('/profile', 'PATCH', { available: value })); }
    catch (e) { notice(errorMessage(e)); } finally { setAvailabilityBusy(false); }
  }
  function changeMode(next: Mode) {
    if (next === mode) return;
    tap(); setMode(next);
  }
  return <div className="discover-page">
    <Heading title={copy.tabs.discover} description={copy.discover.intro} action={<button type="button" className="filter-button" aria-label={copy.discover.filters} onClick={filters}><SlidersHorizontal size={19} /> <span>{copy.discover.filters}</span></button>} />
    <div className="discovery-tabs" aria-label="Подборки">
      <button className={mode === 'all' ? 'active' : ''} aria-pressed={mode === 'all'} onClick={() => changeMode('all')}><Sparkles size={16} />{copy.discover.forYou}</button>
      <button className={mode === 'shared' ? 'active' : ''} aria-pressed={mode === 'shared'} onClick={() => changeMode('shared')}><Heart size={16} />{copy.discover.interests}</button>
      <button className={mode === 'friends' ? 'active' : ''} aria-pressed={mode === 'friends'} onClick={() => changeMode('friends')}><UsersRound size={16} />{copy.discover.friendship}</button>
    </div>
    <div className="discover-grid">
      <section className="main-deck" aria-label="Анкеты">
        {loading ? <Skeleton /> : error ? <Empty icon={Compass} title="Не удалось загрузить анкеты" description={error} action={<button className="secondary" onClick={() => setReload(r => r + 1)}>Повторить</button>} />
          : current ? <>
            <div className="deck-stack">
              <AnimatePresence mode="wait" initial={false}><SwipeCard key={current.id} profile={current} react={react} busy={busy} onlyFriends={onlyFriends} details={() => details(current, onlyFriends)} test={test || current.test} /></AnimatePresence>
            </div>
            <div className="profile-caption surface">
              <div className="caption-top"><span className="goal-tag"><Heart size={13} />{current.goals[0]}</span>{common > 0 && <span className="common-count"><Sparkles size={14} />{common} {commonLabel}</span>}</div>
              {current.bio && <button className="bio-link" onClick={() => details(current, onlyFriends)}>{current.bio}</button>}
              <div className="chip-set">{current.interests.slice(0, 3).map(v => <span className={`chip ${v.common ? 'common-tag' : ''}`} key={v.id}>{v.emoji} {v.label}</span>)}</div>
            </div>
            <div className="deck-actions">
              <IconButton icon={RotateCcw} label="Вернуть последнюю пропущенную анкету" onClick={undoPass} className="undo-action" disabled={busy} />
              <IconButton icon={X} label="Пропустить" onClick={() => void react('pass')} className="pass-action" disabled={busy} />
              <IconButton icon={onlyFriends ? UserRoundPlus : Heart} label={onlyFriends ? "Предложить дружбу" : "Нравится"} onClick={() => void react('like')} className={onlyFriends ? "like-action friendship-action" : "like-action"} disabled={busy} />
              {!onlyFriends && <IconButton icon={UserRoundPlus} label="Предложить дружбу" onClick={() => friend(current)} className="friend-action" disabled={busy} />}
            </div>
            <p className="deck-hint">Влево — пропустить · Вправо — {onlyFriends ? "предложить дружбу" : "нравится"}</p>
          </> : <Empty icon={Compass} title={copy.discover.empty} description={copy.discover.emptyHint} action={<div className="inline-actions"><button className="secondary" onClick={filters}><SlidersHorizontal size={17} />Изменить фильтры</button><button className="text-button" onClick={() => setReload(r => r + 1)}>Обновить</button>{undo && <button className="text-button" onClick={undoPass}>Вернуть анкету</button>}</div>} />}
      </section>
      <aside className="discover-rail" aria-label="Советы и подборки">
        <article className="daily-card">
          <div className="daily-art" aria-hidden="true"><span className="daily-orbit one" /><span className="daily-orbit two" /><CircleHelp /><Sparkles /></div>
          <div className="rail-label"><span><Sparkles size={17} /></span>Вопрос дня</div>
          <h2>{question}</h2><p>Хороший повод начать разговор.</p>
          <button className="daily-link" onClick={() => setQuestionOpen(true)}>Тема для разговора <ArrowRight size={16} /></button>
        </article>
        <article className="surface rail-card availability-card">
          <div className="rail-icon coral"><MessageCircle size={21} /></div>
          <div><h2>Хочу пообщаться</h2><p>Покажи, что ты открыт(а) к разговору сейчас.</p></div>
          <Toggle label="Хочу пообщаться сейчас" checked={Boolean(me.profile?.available)} onChange={available} />
        </article>
        <article className="surface rail-card people-card">
          <div className="rail-label"><span><UsersRound size={18} /></span>Общие интересы</div>
          {picks.length ? <>
            <div className="suggestions">{picks.slice(0, 2).map(p => <button key={p.id} className="suggestion" onClick={() => details(p)}><Avatar profile={p} size={39} /><div><strong>{p.firstName}, {p.age}</strong><small>{p.interests.filter(i => i.common).slice(0, 2).map(i => i.label).join(' · ') || p.city}</small></div><ChevronRight size={15} /></button>)}</div>
            <button className="text-button browse-link" onClick={() => changeMode('shared')}>Смотреть подборку <ArrowRight size={16} /></button>
          </> : <p>Добавь интересы в профиль, чтобы находить близких по духу людей.</p>}
        </article>
      </aside>
    </div>
    <AnimatePresence>{questionOpen && <Sheet title="Вопрос дня" close={() => setQuestionOpen(false)}><div className="form-stack"><div className="welcome-tile"><Sparkles /><div><b>{question}</b><p>Поделись вопросом в беседе, когда захочешь.</p></div></div>
      <div className="sheet-footer"><button className="secondary" onClick={() => setQuestionIndex(i => (i + 1) % dailyQuestions.length)}>Другой вопрос</button><button className="primary" onClick={async () => { try { await navigator.clipboard.writeText(question); notice('Вопрос скопирован'); } catch { notice('Не удалось скопировать вопрос'); } }}>Скопировать</button></div>
    </div></Sheet>}</AnimatePresence>
  </div>;
}
