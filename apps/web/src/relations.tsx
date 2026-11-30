import { useEffect, useState } from 'react';
import { ChevronRight, Heart, Search, UserRoundCheck, UserRoundPlus, UsersRound } from 'lucide-react';
import { api, errorMessage } from './api';
import { Avatar, Empty, Heading, Skeleton } from './ui';
import { tap } from './telegram';
import type { Card, Page, Relation } from './types';
import type { Matched, Notice, PersonAction } from './discover';

const friendTabs = [['find', 'Найти друзей'], ['incoming', 'Входящие'], ['outgoing', 'Исходящие'], ['friends', 'Мои друзья']];
const likeTabs = [['likes-in', 'Входящие'], ['likes-out', 'Отправленные'], ['matches', 'Взаимные'], ['new', 'Новые']];
const initial: Page<Relation> = { items: [], next: null };
export default function Relations({ kind, start, version, notice, details, friend, matched, openChat, goDiscover, test }: {
  kind: 'friends' | 'likes'; start?: string; version: number; notice: Notice; details: PersonAction; friend: PersonAction;
  matched: Matched; openChat: (id: string) => void; goDiscover: () => void; test: boolean;
}) {
  const tabs = kind === 'friends' ? friendTabs : likeTabs;
  const [tab, setTab] = useState(start ?? tabs[0][0]);
  const [page, setPage] = useState(initial);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => { if (start) setTab(start); }, [start]);
  useEffect(() => {
    let current = true;
    setLoading(true); setError('');
    const data = tab === 'find' ? api<Card[]>('/discover?mode=friends').then(items => ({
      items: items.map(profile => ({ id: profile.id, profile, createdAt: '' })), next: null,
    })) : api<Page<Relation>>(`/relationships/${tab}`);
    void data.then(value => { if (current) setPage(value); }, e => { if (current) setError(errorMessage(e)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [tab, version, reload]);

  async function more() {
    if (page.next === null || busy) return;
    setBusy('page');
    try { const rest = await api<Page<Relation>>(`/relationships/${tab}?offset=${page.next}`); setPage(p => ({ items: [...p.items, ...rest.items], next: rest.next })); }
    catch (e) { notice(errorMessage(e)); } finally { setBusy(''); }
  }
  async function reply(item: Relation, accept: boolean) {
    setBusy(item.id);
    try {
      const result = await api<{ conversationId?: string }>(`/friends/${item.id}`, 'PATCH', { accept });
      setReload(i => i + 1); notice(accept ? 'Предложение принято' : 'Предложение отклонено');
      if (result.conversationId) openChat(result.conversationId);
    } catch (e) { notice(errorMessage(e)); } finally { setBusy(''); }
  }
  async function like(profile: Card) {
    setBusy(profile.id);
    try {
      const result = await api<{ matched: boolean; conversationId?: string }>(`/profiles/${profile.id}/reaction`, 'POST', { action: 'like' });
      if (result.matched && result.conversationId) { setTab('matches'); matched(profile, result.conversationId); }
      else if (result.conversationId) { openChat(result.conversationId); }
      else notice('Симпатия отправлена');
    } catch (e) { notice(errorMessage(e)); } finally { setBusy(''); }
  }
  const status: Record<string, string> = { PENDING: 'Ожидает ответа', ACCEPTED: 'Принято', DECLINED: 'Отклонено' };
  return <div className="section-page">
    <Heading title={kind === 'friends' ? 'Друзья' : 'Симпатии'} description={kind === 'friends' ? 'Новые лица и компания для любимых дел.' : 'Знакомства, которые могут стать взаимными.'} />
    <div className="discovery-tabs relation-tabs" aria-label="Подразделы">{tabs.map(([id, label]) => <button key={id} className={tab === id ? 'active' : ''} aria-pressed={tab === id} onClick={() => { tap(); setTab(id); }}>{label}</button>)}</div>
    {loading ? <Skeleton /> : error ? <Empty icon={Search} title="Не удалось загрузить раздел" description={error} action={<button className="secondary" onClick={() => setReload(i => i + 1)}>Повторить</button>} /> : !page.items.length ? <Empty
      icon={kind === 'friends' ? UsersRound : Heart} title={kind === 'friends' ? 'Новые друзья ещё впереди' : 'Твоя история только начинается'}
      description={kind === 'friends' ? 'Загляни в подборку и отправь приветствие.' : 'Лайк — простой способ сделать первый шаг.'}
      action={<button className="secondary" onClick={kind === 'friends' && tab !== 'find' ? () => setTab('find') : goDiscover}>{kind === 'friends' && tab !== 'find' ? 'Найти друзей' : 'Смотреть знакомства'}</button>} /> :
      <div className={`relation-list ${tab === 'find' ? 'friend-grid' : ''}`}>
        {page.items.map(item => <article className="surface relation-item" key={item.id}>
          <button className="person-line" onClick={() => details(item.profile)}><Avatar size={53} profile={item.profile} /><div><strong>{item.profile.firstName}, {item.profile.age}</strong><small>{item.profile.city}{test || item.profile.test ? ' · Тестовая анкета' : ''}</small></div><ChevronRight size={17} /></button>
          {item.greeting && <p>{item.greeting}</p>}
          {tab === 'outgoing' && item.status && <span className="chip">{status[item.status]}</span>}
          {tab === 'find' && <button className="secondary" onClick={() => friend(item.profile)}><UserRoundPlus size={17} />Предложить дружбу</button>}
          {tab === 'likes-in' && <button className="secondary" disabled={busy === item.id} onClick={() => like(item.profile)}><Heart size={17} />Ответить взаимностью</button>}
          {tab === 'incoming' && <div className="inline-actions"><button className="primary" disabled={busy === item.id} onClick={() => reply(item, true)}><UserRoundCheck size={17} />Принять</button><button className="secondary" disabled={busy === item.id} onClick={() => reply(item, false)}>Отклонить</button></div>}
        </article>)}
        {page.next !== null && <button className="secondary" disabled={!!busy} onClick={more}>Показать ещё</button>}
      </div>}
  </div>;
}
