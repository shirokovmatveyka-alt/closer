import { useState, useEffect } from 'react';
import {
  ArrowDownRight, Bell, ChevronRight, CircleHelp, Eye, EyeOff, Heart, IdCard, MapPin, Moon, Pause, Plus,
  Settings2, ShieldCheck, SlidersHorizontal, UsersRound, type LucideIcon,
} from 'lucide-react';
import { notificationTypes, privacy, rules } from '../../../config/catalog';
import { api, errorMessage } from './api';
import { requestPermission } from './telegram';
import { Avatar, Empty, Heading, Sheet, ToggleRow } from './ui';
import type { Card, Me, Page, Section, Settings, Theme } from './types';
import type { Notice, PersonAction } from './discover';

const items: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: 'notifications', label: 'Уведомления', icon: Bell }, { id: 'privacy', label: 'Конфиденциальность', icon: ShieldCheck },
  { id: 'theme', label: 'Оформление', icon: Moon }, { id: 'blocked', label: 'Заблокированные', icon: EyeOff },
  { id: 'support', label: 'Поддержка', icon: CircleHelp }, { id: 'legal', label: 'Правила и политика', icon: IdCard },
  { id: 'account', label: 'Управление аккаунтом', icon: Settings2 },
];
const notificationNames = ['Новые лайки', 'Предложения дружбы', 'Взаимные симпатии', 'Новые сообщения', 'Принятые предложения', 'Ответы поддержки', 'Новости Closer'];
const defaults: Settings = { theme: 'system', showActivity: false, shareMatch: false, shareFriend: false, confirmContact: true, notifications: [] };
const agePlural = new Intl.PluralRules('ru');

export default function Profile({ me, edit, preview, filter, section, test }: { me: Me; edit: () => void; preview: PersonAction; filter: () => void; section: (value: Section) => void; test: boolean }) {
  const p = me.profile;
  if (!p) return null;
  const plural = agePlural.select(p.age);
  const ageUnit = plural === 'one' ? 'год' : plural === 'few' ? 'года' : 'лет';
  return <div className="section-page">
    <Heading title="Профиль" description="Твоя анкета и настройки знакомства." />
    <article className="surface own-profile">
      <div className="own-banner" />
      <div className="own-profile-main">
        <Avatar profile={p} size={98} />
        <div className="own-identity">
          <h2>{p.firstName}{p.lastName ? ` ${p.lastName}` : ''}</h2>
          <p><span className="own-age">{p.age} {ageUnit}</span>
            {p.city && <span className="own-city"><MapPin size={16} />{p.city}</span>}</p>
          {test && <span className="chip">Тестовая анкета</span>}
        </div>
        <button className="primary" onClick={edit}>Редактировать</button>
      </div>
      {(p.hidden || p.paused || p.moderation !== 'APPROVED') && <p className="own-status">{p.hidden ? 'Анкета скрыта. ' : ''}{p.paused ? 'Знакомства приостановлены. ' : ''}{p.moderation === 'PENDING' ? 'Анкета на проверке.' : p.moderation === 'REJECTED' ? 'Анкета отклонена. Обнови данные для повторной проверки.' : ''}</p>}
      <div className="profile-metrics">
        <div><Heart size={20} /><strong>{me.matches}</strong><span>Симпатии</span></div>
        <div><UsersRound size={20} /><strong>{me.friends}</strong><span>Друзья</span></div>
        <div><IdCard size={20} /><strong>{p.completion}%</strong><span>Анкета</span></div>
      </div>
      {p.completion < 100 && <p className="subtle own-tip">Добавь интересы, описание или ещё одно фото, чтобы было легче начать разговор.</p>}
    </article>

    <div className="profile-grid">
      <section className="surface profile-panel form-stack"><h2>Моя анкета</h2>
        {p.bio && <p className="wrapped-text">{p.bio}</p>}
        <div className="chip-set">{p.goals.map(v => <span className="chip selected" key={v}>{v}</span>)}</div>
        <div className="chip-set">{p.interests.map(v => <span className="chip" key={v.id}>{v.emoji} {v.label}</span>)}</div>
        <div className="own-gallery">{p.photos.map((photo, i) => <img key={photo.id} src={photo.thumbnail} alt={`Фото ${i + 1}`} loading="lazy" />)}{p.photos.length < 6 && <button onClick={edit} aria-label="Добавить фотографию"><Plus /></button>}</div>
        <div className="inline-actions"><button className="secondary" onClick={() => preview({ ...p, photos: p.photos.filter(photo => !photo.status || photo.status === 'APPROVED') })}><Eye size={17} />Предпросмотр</button><button className="secondary" onClick={filter}><SlidersHorizontal size={17} />Предпочтения</button></div>
      </section>
      <section className="surface profile-panel form-stack"><h2>Настройки</h2><div className="menu-list">
        {items.map(({ id, label, icon: Icon }) => <button key={id} onClick={() => section(id)}><Icon size={19} />{label}<ChevronRight size={16} /></button>)}
        {me.role && <a href="/admin"><ShieldCheck size={19} />Панель модерации<ArrowDownRight size={16} /></a>}
      </div></section>
    </div>
  </div>;
}

type Ticket = { id: string; text: string; reply: string | null; createdAt: string };
type Blocked = { id: string; firstName: string };
export function ProfileSettings({ section, me, changed, close, notice, deleted }: { section: Section; me: Me; changed: (value: Me) => void; close: () => void; notice: Notice; deleted: () => void }) {
  const settings = me.settings ?? defaults;
  const [busy, setBusy] = useState(false);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [blocks, setBlocks] = useState<Page<Blocked>>({ items: [], next: null });
  const [text, setText] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [allowPending, setAllowPending] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const title = items.find(item => item.id === section)!.label;

  useEffect(() => {
    let active = true;
    setLoadError('');
    if (section === 'support') void api<Ticket[]>('/support').then(v => { if (active) setTickets(v); }).catch(e => { if (active) setLoadError(errorMessage(e)); });
    if (section === 'blocked') void api<Page<Blocked>>('/blocks').then(v => { if (active) setBlocks(v); }).catch(e => { if (active) setLoadError(errorMessage(e)); });
    return () => { active = false; };
  }, [section, refresh]);
  async function save(value: Partial<Settings>) {
    if (busy) return;
    setBusy(true);
    try { changed({ ...me, settings: await api<Settings>('/settings', 'PATCH', value) }); }
    catch (e) { notice(errorMessage(e)); } finally { setBusy(false); }
  }
  async function updateProfile(value: { hidden?: boolean; paused?: boolean }) {
    if (busy) return;
    setBusy(true);
    try { changed(await api<Me>('/profile', 'PATCH', value)); }
    catch (e) { notice(errorMessage(e)); } finally { setBusy(false); }
  }
  async function permission() {
    setBusy(true);
    try {
      if (!await requestPermission()) { notice('Разрешение не получено. Можно открыть бота и отправить /start.'); return; }
      setAllowPending(true);
      for (let attempt = 0; attempt < 4; attempt++) {
        const value = await api<Me>('/me');
        if (value.canMessage) { changed(value); setAllowPending(false); break; }
        await new Promise(resolve => setTimeout(resolve, 450));
      }
    } catch (e) { notice(errorMessage(e)); } finally { setBusy(false); }
  }
  async function sendTicket(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { const ticket = await api<Ticket>('/support', 'POST', { text }); setTickets(t => [ticket, ...t]); setText(''); notice('Обращение отправлено'); }
    catch (e) { notice(errorMessage(e)); } finally { setBusy(false); }
  }
  async function unblock(id: string) {
    setBusy(true);
    try { await api(`/profiles/${id}/block`, 'PUT', { blocked: false }); setBlocks(p => ({ ...p, items: p.items.filter(b => b.id !== id) })); }
    catch (e) { notice(errorMessage(e)); } finally { setBusy(false); }
  }
  async function deleteAccount() {
    setBusy(true);
    try { await api('/me', 'DELETE', { confirm: true }); deleted(); }
    catch (e) { notice(errorMessage(e)); } finally { setBusy(false); }
  }
  return <Sheet title={title} close={close}>
    {loadError && <div className="form-stack"><p>{loadError}</p><button className="secondary" onClick={() => setRefresh(v => v + 1)}>Повторить</button></div>}
    {section === 'theme' && <div className="form-stack"><p className="subtle">Системная тема следует настройкам Telegram или устройства.</p><div className="discovery-tabs">
      {([['system', 'Системная'], ['light', 'Светлая'], ['dark', 'Тёмная']] as const).map(([value, label]) => <button key={value} disabled={busy} className={settings.theme === value ? 'active' : ''} onClick={() => save({ theme: value as Theme })}>{label}</button>)}
    </div></div>}
    {section === 'privacy' && <div className="form-stack switches">
      <ToggleRow label="Показывать недавнюю активность" checked={settings.showActivity} change={showActivity => save({ showActivity })} />
      <ToggleRow label="Показывать Telegram после взаимной симпатии" checked={settings.shareMatch} change={shareMatch => save({ shareMatch })} />
      <ToggleRow label="Показывать Telegram после принятия дружбы" checked={settings.shareFriend} change={shareFriend => save({ shareFriend })} />
      <ToggleRow label="Сначала спросить моего разрешения" hint="Запрос на обмен появится в диалоге." checked={settings.confirmContact} change={confirmContact => save({ confirmContact })} />
      <p className="subtle">Когда ты раскрываешь контакт, собеседник может его сохранить.</p>
      <ToggleRow label="Скрыть анкету" hint="Анкета исчезнет из поиска." checked={Boolean(me.profile?.hidden)} change={hidden => updateProfile({ hidden })} />
      <ToggleRow label="Приостановить знакомства" hint="Диалоги останутся в списке." checked={Boolean(me.profile?.paused)} change={paused => updateProfile({ paused })} />
    </div>}
    {section === 'notifications' && <div className="form-stack switches">
      {!me.canMessage && <div className="welcome-tile"><Bell /><div><b>Разреши боту писать тебе</b><p>{allowPending ? 'Telegram подтвердил разрешение. Дождись обновления или открой бота и отправь /start.' : 'Уведомления доставляются через Telegram. Можно выбрать события ниже.'}</p><button className="text-button" disabled={busy} onClick={permission}>Разрешить уведомления</button></div></div>}
      {notificationTypes.map((type, i) => <ToggleRow key={type} label={notificationNames[i]} checked={settings.notifications.includes(type)} change={v => save({ notifications: v ? [...settings.notifications, type] : settings.notifications.filter(n => n !== type) })} />)}
    </div>}
    {section === 'blocked' && <div className="form-stack">
      {!blocks.items.length && !loadError && <Empty icon={EyeOff} title="Здесь пусто" description="Заблокированные пользователи появятся в этом списке." />}
      {blocks.items.map(b => <div className="toggle-row" key={b.id}><strong>{b.firstName}</strong><button className="secondary" disabled={busy} onClick={() => unblock(b.id)}>Разблокировать</button></div>)}
      {blocks.next !== null && <button className="secondary" onClick={async () => { try { const v = await api<Page<Blocked>>(`/blocks?offset=${blocks.next}`); setBlocks(b => ({ items: [...b.items, ...v.items], next: v.next })); } catch (e) { notice(errorMessage(e)); } }}>Ещё</button>}
    </div>}
    {section === 'support' && <div className="form-stack">
      <form className="form-stack" onSubmit={sendTicket}><label>Чем помочь?<textarea value={text} onChange={e => setText(e.target.value)} rows={4} minLength={5} maxLength={2000} required /></label><button className="primary" disabled={busy}>Отправить обращение</button></form>
      {tickets.map(t => <article className="ticket" key={t.id}><small>{new Date(t.createdAt).toLocaleDateString('ru')}</small><p className="wrapped-text">{t.text}</p><b>{t.reply ? 'Ответ поддержки' : 'Ожидает ответа'}</b>{t.reply && <p className="wrapped-text">{t.reply}</p>}</article>)}
    </div>}
    {section === 'legal' && <div className="form-stack"><h3>Правила сообщества</h3><p>{rules}</p><h3>Политика конфиденциальности</h3><p>{privacy}</p></div>}
    {section === 'account' && <div className="form-stack"><div className="welcome-tile"><Pause /><div><b>Удалить аккаунт</b><p>Имя, анкета, фотографии и диалоги будут удалены. Восстановить аккаунт нельзя.</p></div></div>
      <label className="check-label"><input type="checkbox" checked={confirmDelete} onChange={e => setConfirmDelete(e.target.checked)} />Подтверждаю удаление аккаунта</label>
      <button className="danger" disabled={!confirmDelete || busy} onClick={deleteAccount}>Удалить аккаунт</button>
    </div>}
  </Sheet>;
}
