import { useEffect, useState } from 'react';
import { ArrowLeft, Flag, LayoutDashboard, Search, Settings2, ShieldCheck, UsersRound } from 'lucide-react';
import { api, ApiError, errorMessage, q } from './api';
import { Avatar, Brand, ChoiceField, Empty, Heading, Sheet, Skeleton } from './ui';
import { ticketNames } from './feedback';
import type { Card, Me, Page, Ticket } from './types';
import type { Notice } from './discover';

type UserRow = { id: string; telegramId: string; username?: string; name: string; banned: boolean; bannedUntil?: string; role?: string; moderation?: string; profile?: Card };
type Report = { id: string; reason: string; status: string; toId?: string; fromId?: string; details?: string; evidence?: {text: string; createdAt: string; photoIds?: string[]}[]; createdAt: string };
type Catalog = { id: string; label: string; emoji: string; enabled: boolean };
type Setting = { key: string; value: string };
type Audit = { id: string; action: string; target?: string; actorId?: string; createdAt: string };
type View = 'stats' | 'users' | 'reports' | 'support' | 'catalog' | 'config' | 'audit';
type Row = UserRow | Report | Ticket | Catalog | Setting | Audit;
const labels: Record<View, string> = { stats: 'Обзор', users: 'Пользователи', reports: 'Жалобы', support: 'Поддержка', catalog: 'Интересы', config: 'Настройки', audit: 'Журнал' };
const statNames: Record<string, string> = { users: 'Зарегистрировано', day: 'Активны за сутки', week: 'Активны за неделю', month: 'Активны за месяц', newUsers: 'Новых анкет за неделю', likes: 'Лайки', matches: 'Взаимные симпатии', requests: 'Предложения дружбы', dialogs: 'Диалоги', reports: 'Жалобы', conversion: 'Конверсия регистрации' };
const blank: Catalog = { id: '', label: '', emoji: '', enabled: true };
const modNames: Record<string, string> = { APPROVE: 'Одобрить анкету', REJECT: 'Отклонить анкету', BAN: 'Заблокировать навсегда', TEMP_BAN: 'Заблокировать временно', UNBAN: 'Снять блокировку', APPROVE_PHOTO: 'Одобрить фотографию', REJECT_PHOTO: 'Отклонить фотографию' };

export default function Admin({ me, notice, changed }: { me: Me; notice: Notice; changed: (me: Me) => void }) {
  const [view, setView] = useState<View>(() => {
    const view = new URLSearchParams(location.search).get('view');
    return view === 'support' || view === 'reports' ? view : 'stats';
  });
  const [records, setRecords] = useState<Page<Row>>();
  const [stats, setStats] = useState<Record<string, number>>();
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState<UserRow>();
  const [action, setAction] = useState('');
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [removing, setRemoving] = useState(false);
  const [hours, setHours] = useState(24);
  const [photoId, setPhotoId] = useState('');
  const [report, setReport] = useState<Report>();
  const [reportPhoto, setReportPhoto] = useState<string>();
  const [ticket, setTicket] = useState<Ticket>();
  const [ticketPhoto, setTicketPhoto] = useState(false);
  const [catalog, setCatalog] = useState<Catalog>();
  const [reply, setReply] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [review, setReview] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const isAdmin = me.role === 'ADMIN';
  const endpoint = `/admin/${view}${view === 'users' ? `?search=${q(search)}` : ''}`;

  useEffect(() => {
    if (!me.role) return;
    let active = true;
    setLoading(true); setError('');
    const timer = setTimeout(() => {
      if (view === 'stats') void api<Record<string, number>>(endpoint).then(data => { if (active) setStats(data); })
        .catch(e => { if (active) setError(errorMessage(e)); }).finally(() => { if (active) setLoading(false); });
      else void api<Page<Row>>(endpoint).then(data => {
        if (!active) return;
        setRecords(data);
        if (view === 'config') setReview((data.items as Setting[]).some(v => v.key === 'requireReview' && v.value === 'true'));
      }).catch(e => { if (active) setError(errorMessage(e)); }).finally(() => { if (active) setLoading(false); });
    }, view === 'users' && search ? 200 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [endpoint, me.role, refresh, search, view]);

  async function unlock(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await api('/admin/unlock', 'POST', { password });
      changed(await api<Me>('/me'));
    } catch (e) { notice(errorMessage(e)); }
    finally { setPassword(''); setBusy(false); }
  }
  async function mutate(fn: () => Promise<unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    try { await fn(); setRefresh(v => v + 1); notice(success); }
    catch (e) {
      notice(errorMessage(e));
      if (e instanceof ApiError && e.status === 403 && me.adminOwner) {
        void api<Me>('/me').then(changed, () => {});
      }
    } finally { setBusy(false); }
  }
  async function evidence(id: string) {
    try { setReport(await api<Report>(`/admin/reports/${id}`)); } catch (e) { notice(errorMessage(e)); }
  }
  async function more() {
    if (!records || records.next === null) return;
    try {
      const next = await api<Page<Row>>(`${endpoint}${view === 'users' ? '&' : '?'}offset=${records.next}`);
      setRecords({ items: [...records.items, ...next.items], next: next.next });
    } catch (e) { notice(errorMessage(e)); }
  }
  function chooseUser(row: UserRow) { setTarget(row); setAction(''); setReason(''); setPhotoId(''); }
  const views: View[] = isAdmin ? ['stats', 'users', 'reports', 'support', 'catalog', 'config', 'audit'] : ['stats', 'users', 'reports', 'support', 'catalog'];
  if (!me.role && me.adminOwner) return <main className="entry"><Brand />
    <form className="surface profile-panel form-stack admin-password" onSubmit={unlock}>
      <ShieldCheck size={29} /><h1>Вход в панель Closer</h1>
      <label>Пароль панели<input type="password" autoComplete="current-password" value={password} maxLength={256}
        onChange={event => setPassword(event.target.value)} required /></label>
      <button className="primary" disabled={busy || !password}>Войти</button>
      <a className="secondary" href="/">В Closer</a>
    </form></main>;
  if (!me.role) return <main className="entry"><Brand /><Empty icon={ShieldCheck} title="Доступ ограничен" description="Панель доступна администраторам и модераторам." action={<a href="/" className="secondary">В Closer</a>} /></main>;
  return <main className="admin-page">
    <header className="admin-bar"><Brand /><a href="/" className="secondary"><ArrowLeft size={17} />В Closer</a></header>
    <Heading title="Модерация" description={isAdmin ? 'Доступ администратора' : 'Доступ модератора'} />
    <div className="discovery-tabs">{views.map(v => <button key={v} className={view === v ? 'active' : ''} onClick={() => { setView(v); setRecords(undefined); setLoading(true); }}>{labels[v]}</button>)}</div>
    {view === 'users' && <label className="search-field"><Search size={20} /><input aria-label="Поиск пользователей" placeholder="ID или username" value={search} onChange={e => setSearch(e.target.value)} /></label>}
    {error ? <Empty icon={LayoutDashboard} title="Не удалось загрузить" description={error} action={<button className="secondary" onClick={() => setRefresh(r => r + 1)}>Повторить</button>} /> : loading ? <Skeleton /> : <>
      {view === 'stats' && stats && <div className="admin-stats">{Object.entries(statNames).map(([key, label]) => <article className="surface" key={key}><small>{label}</small><b>{stats[key]}{key === 'conversion' ? '%' : ''}</b></article>)}</div>}
      {view === 'users' && <div className="surface admin-rows">{(records?.items as UserRow[] ?? []).map(v => <button className="person-line" key={v.id} onClick={() => chooseUser(v)}><Avatar profile={v.profile ?? { firstName: v.name, photos: [] }} /><div><strong>{v.name}</strong><small>{v.username ? `@${v.username}` : 'Без username'} · {v.telegramId}</small></div><span className="chip">{v.banned ? 'Заблокирован' : v.bannedUntil && Date.parse(v.bannedUntil) > Date.now() ? 'Временная блокировка' : v.moderation || 'Без анкеты'}</span></button>)}</div>}
      {view === 'reports' && <div className="surface admin-rows">{(records?.items as Report[] ?? []).map(v => <button className="person-line" onClick={() => evidence(v.id)} key={v.id}><Flag size={21} /><div><strong>{v.reason}</strong><small>{new Date(v.createdAt).toLocaleDateString('ru')}</small></div><span className="chip">{({ OPEN: 'Открыта', RESOLVED: 'Обработана', DISMISSED: 'Отклонена' } as Record<string, string>)[v.status]}</span></button>)}</div>}
      {view === 'support' && <div className="surface admin-rows">{(records?.items as Ticket[] ?? []).map(v => <button className="person-line" onClick={() => { setTicket(v); setReply(v.reply ?? ''); }} key={v.id}><div><strong>{v.text.slice(0, 96)}</strong><small>{ticketNames[v.kind]} · {new Date(v.createdAt).toLocaleDateString('ru')}</small></div><span className="chip">{v.reply ? 'Отвечено' : 'Новое'}</span></button>)}</div>}
      {view === 'catalog' && <div className="surface profile-panel form-stack">{isAdmin && <button className="primary" onClick={() => setCatalog(blank)}>Добавить интерес</button>}
        <div className="chip-set">{(records?.items as Catalog[] ?? []).map(v => isAdmin ? <button className={`chip ${v.enabled ? 'selected' : ''}`} key={v.id} onClick={() => setCatalog(v)}>{v.emoji} {v.label}</button> : <span className="chip" key={v.id}>{v.emoji} {v.label}</span>)}</div></div>}
      {view === 'config' && <div className="surface profile-panel form-stack"><Settings2 size={24} /><label className="check-label"><input type="checkbox" checked={review} disabled={busy} onChange={e => { const value = e.target.checked; void mutate(() => api('/admin/config', 'PUT', { key: 'requireReview', value: String(value) }), 'Настройки обновлены'); }} />Проверять новые анкеты и новые фото перед публикацией</label>
        <form className="form-stack edit-group" onSubmit={e => { e.preventDefault(); void mutate(async () => { const r = await api<{ count: number }>('/admin/announcement', 'POST', { text: announcement }); setAnnouncement(''); notice(`Добавлено в очередь: ${r.count}`); }, 'Объявление добавлено в очередь'); }}>
          <label>Объявление для подписавшихся на новости<textarea value={announcement} onChange={e => setAnnouncement(e.target.value)} maxLength={1000} rows={4} required /></label><button className="primary" disabled={busy}>Отправить объявление</button></form>
      </div>}
      {view === 'audit' && <div className="surface admin-rows">{(records?.items as Audit[] ?? []).map(v => <div className="person-line" key={v.id}><div><strong>{v.action}</strong><small>{new Date(v.createdAt).toLocaleString('ru')} {v.actorId}</small></div>{v.target && <small>{v.target}</small>}</div>)}</div>}
      {view !== 'stats' && !['catalog', 'config'].includes(view) && !records?.items.length && <Empty icon={UsersRound} title="Пока нет записей" />}
      {records && records.next !== null && <button className="secondary" onClick={more}>Загрузить ещё</button>}
    </>}
    {target && <Sheet title={target.name} close={() => setTarget(undefined)} wide><div className="form-stack">
      <div className="person-line"><Avatar profile={target.profile} /><div><strong>{target.username ? `@${target.username}` : 'Без username'}</strong><small>ID Telegram · {target.telegramId}</small></div></div>
      {target.profile && <><p className="wrapped-text">{target.profile.bio}</p><div className="own-gallery">{target.profile.photos.map(p => <button type="button" key={p.id} className={photoId === p.id ? 'picked-photo' : ''} onClick={() => { setPhotoId(p.id); setAction('APPROVE_PHOTO'); }}><img src={`${p.thumbnail}&review=1`} alt={p.status ?? 'Фото'} /><span>{p.status}</span></button>)}</div></>}
      <form className="form-stack" onSubmit={e => { e.preventDefault(); void mutate(async () => { await api(`/admin/users/${target.id}`, 'POST', { action, reason, hours, photoId: photoId || undefined }); setTarget(undefined); }, 'Решение сохранено'); }}>
        <ChoiceField label="Действие" value={action} change={setAction} options={Object.entries(modNames)
          .filter(([id]) => (id !== 'BAN' || isAdmin) && (!id.includes('PHOTO') || photoId))
          .map(([value, label]) => ({ value, label }))} />
        {action === 'TEMP_BAN' && <label>Часы<input type="number" min={1} max={8760} value={hours} onChange={e => setHours(Number(e.target.value))} /></label>}
        <label>Основание<textarea value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={500} rows={3} required /></label>
        <button className="primary" disabled={busy || !action}>Применить</button>
      </form>
      {isAdmin && target.id !== me.id && <button type="button" className="danger" onClick={() => { setReason(''); setRemoving(true); }}>Удалить пользователя</button>}
    </div>{removing && <Sheet title="Удалить пользователя" close={() => setRemoving(false)}>
      <form className="form-stack" onSubmit={e => {
        e.preventDefault();
        void mutate(async () => {
          await api(`/admin/users/${target.id}`, 'DELETE', { confirm: true, reason });
          setRemoving(false); setTarget(undefined);
        }, 'Пользователь удалён');
      }}>
        <p>Анкета, фотографии и диалоги пользователя {target.name} будут удалены. Пользователь сможет зарегистрироваться заново.</p>
        <label>Причина удаления<textarea value={reason} onChange={event => setReason(event.target.value)} rows={3} minLength={3} maxLength={500} required /></label>
        <button className="danger" disabled={busy || reason.trim().length < 3}>Удалить аккаунт</button>
      </form>
    </Sheet>}</Sheet>}
    {report && <Sheet title="Материалы жалобы" close={() => setReport(undefined)}><div className="form-stack">
      <p><strong>{report.reason}</strong></p><p className="wrapped-text">{report.details}</p>{report.evidence?.map((v, i) => <blockquote className="ticket" key={i}>{v.text || 'В сообщении была фотография'}<br /><small>{new Date(v.createdAt).toLocaleString('ru')}</small>
        {v.photoIds?.map(photo => <button type="button" className="text-button" key={photo} onClick={() => setReportPhoto(photo)}>Открыть фото из жалобы</button>)}
      </blockquote>)}
      {report.toId && <button className="secondary" onClick={() => { setSearch(report.toId!); setView('users'); setReport(undefined); }}>Найти пользователя</button>}
      {report.status === 'OPEN' && <div className="inline-actions">{(['RESOLVED', 'DISMISSED'] as const).map(state => <button key={state} disabled={busy} className={state === 'RESOLVED' ? 'primary' : 'secondary'} onClick={() => mutate(async () => { await api(`/admin/reports/${report.id}`, 'PATCH', { state }); setReport(undefined); }, 'Жалоба обработана')}>{state === 'RESOLVED' ? 'Обработана' : 'Отклонить'}</button>)}</div>}
    </div>{reportPhoto && <Sheet title="Фотография из жалобы" close={() => setReportPhoto(undefined)}>
      <img className="viewer-photo" src={`/api/admin/reports/${report.id}/media/${reportPhoto}`} alt="Фотография из жалобы" />
    </Sheet>}</Sheet>}
    {ticket && <Sheet title="Обращение в поддержку" close={() => setTicket(undefined)}><form className="form-stack" onSubmit={e => { e.preventDefault(); void mutate(async () => { await api(`/admin/support/${ticket.id}`, 'PATCH', { reply }); setTicket(undefined); }, 'Ответ отправлен'); }}><small>{ticketNames[ticket.kind]} · {ticket.id}</small><p className="wrapped-text">{ticket.text}</p>
      {ticket.assetId && <button type="button" className="secondary" onClick={() => setTicketPhoto(true)}>Открыть скриншот</button>}
      <label>Ответ<textarea value={reply} onChange={e => setReply(e.target.value)} rows={4} maxLength={2000} required /></label><button className="primary" disabled={busy}>Отправить ответ</button></form>{ticketPhoto && <Sheet title="Скриншот обращения" close={() => setTicketPhoto(false)}>
      <img className="viewer-photo" src={`/api/admin/support/${ticket.id}/media`} alt="Скриншот обращения" />
    </Sheet>}</Sheet>}
    {catalog && <Sheet title="Интерес" close={() => setCatalog(undefined)}><form className="form-stack" onSubmit={e => { e.preventDefault(); void mutate(async () => { await api('/admin/catalog', 'PUT', catalog); setCatalog(undefined); }, 'Интерес сохранён'); }}>
      <div className="field-pair"><label>Идентификатор<input value={catalog.id} onChange={e => setCatalog({ ...catalog, id: e.target.value })} disabled={Boolean(records?.items.some(v => 'id' in v && v.id === catalog.id)) && catalog !== blank && (records?.items as Catalog[]).includes(catalog)} pattern="[a-z0-9-]{2,45}" required /></label><label>Эмодзи<input value={catalog.emoji} onChange={e => setCatalog({ ...catalog, emoji: e.target.value })} maxLength={12} /></label></div>
      <label>Название<input value={catalog.label} onChange={e => setCatalog({ ...catalog, label: e.target.value })} maxLength={50} required /></label><label className="check-label"><input type="checkbox" checked={catalog.enabled} onChange={e => setCatalog({ ...catalog, enabled: e.target.checked })} />Доступен в приложении</label>
      <button className="primary" disabled={busy}>Сохранить</button>
    </form></Sheet>}
  </main>;
}
