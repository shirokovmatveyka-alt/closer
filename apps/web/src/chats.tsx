import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { Socket } from 'socket.io-client';
import {
  ArrowLeft, BellOff, Check, CheckCheck, ChevronRight, CircleAlert, Clock3, Flag, Heart, ImagePlus, Link2,
  MessageCircle, MoreHorizontal, Pencil, Pin, RefreshCw, Reply, Search, Send, ShieldOff, Smile, Sparkles, Trash2, X,
} from 'lucide-react';
import { dailyQuestions, starters } from '../../../config/catalog';
import { api, ApiError, errorMessage, q, upload } from './api';
import { backButton, tap, telegramLink } from './telegram';
import { Avatar, Empty, Heading, IconButton, Sheet, Skeleton, Spinner, ToggleRow } from './ui';
import type { Card, Contact, Conversation, History, Me, Message, Page, Photo, Receipt } from './types';
import type { Notice } from './discover';

type Shared = { socket: Socket | null; version: number; notice: Notice };
export function ChatList({ version, notice, open, discover }: Shared & { open: (id: string) => void; discover: () => void }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState<Page<Conversation>>({ items: [], next: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    const timer = setTimeout(() => {
      void api<Page<Conversation>>(`/chats?search=${q(search)}`).then(d => { if (active) setPage(d); }, e => { if (active) setError(errorMessage(e)); }).finally(() => { if (active) setLoading(false); });
    }, search ? 200 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [search, version, reload]);
  async function more() {
    if (page.next === null) return;
    try {
      const next = await api<Page<Conversation>>(`/chats?search=${q(search)}&offset=${page.next}`);
      setPage(p => ({ items: [...new Map([...p.items, ...next.items].map(item => [item.id, item])).values()], next: next.next }));
    } catch (e) { notice(errorMessage(e)); }
  }
  return <div className="section-page chat-list-page"><Heading title="Чаты" description="Продолжи разговор с теми, кто тебе близок." />
    <label className="search-field"><Search size={20} /><input aria-label="Поиск по диалогам" maxLength={80} placeholder="Поиск по диалогам" value={search} onChange={e => setSearch(e.target.value)} /></label>
    {loading ? <Skeleton /> : error ? <Empty icon={MessageCircle} title="Не удалось загрузить чаты" description={error} action={<button className="secondary" onClick={() => setReload(r => r + 1)}>Повторить</button>} />
      : !page.items.length ? <Empty icon={MessageCircle} title={search ? 'Ничего не нашлось' : 'Иногда всё начинается с одного привет'} description={search ? 'Попробуй ввести другое имя.' : 'Диалог появится после взаимной симпатии или принятой дружбы.'} action={<button className="secondary" onClick={search ? () => setSearch('') : discover}>{search ? 'Сбросить поиск' : 'К знакомствам'}</button>} />
      : <div className="surface chat-list">{page.items.map(c => <button className="chat-list-row" key={c.id} onClick={() => open(c.id)}>
        <Avatar profile={c.peer} size={51} /><div><strong>{c.peer.firstName} {c.pinned && <Pin size={13} />}{c.muted && <BellOff size={13} />}</strong><small>{c.last ? `${c.last.mine ? 'Ты: ' : ''}${c.last.text}` : 'Можно начать разговор'}</small></div>
        <div className="chat-row-meta"><small>{c.last && new Date(c.last.createdAt).toLocaleDateString('ru', { day: 'numeric', month: 'short' })}</small>{c.unread > 0 && <span className="count-badge">{c.unread}</span>}</div><ChevronRight size={17} />
      </button>)}{page.next !== null && <button className="secondary" onClick={more}>Загрузить ещё</button>}</div>}
  </div>;
}

const emojis = ['😊','💜','👋','✨','🥰','😂','☕','🌿','👍','🎉','🙈','❤️'];
const turnQuestions = ['Какое суперумение ты бы выбрал(а)?', 'Море или горы?', 'Где ты любишь гулять?', 'Какой запах напоминает тебе дом?', 'Какое занятие помогает тебе отдохнуть?'];
type Outgoing = { text: string; clientId: string; replyToId?: string; assetId?: string };
type ChatOptions = { pinned: boolean; muted: boolean };

export function ChatRoom({ cid, me, socket, version, notice, close, safety, refreshed, active }: Shared & {
  cid: string; me: Me; active: boolean; close: () => void; refreshed: () => void;
  safety: (kind: 'report' | 'block', peer: Card, messageIds?: string[]) => void;
}) {
  const draftKey = `closer:draft:${me.id}:${cid}`;
  const [draft, setDraft] = useState(() => localStorage.getItem(draftKey) ?? '');
  const [photo, setPhoto] = useState<Photo>();
  const [peer, setPeer] = useState<Card>();
  const [receipt, setReceipt] = useState<Receipt>({});
  const [items, setItems] = useState<Message[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [paging, setPaging] = useState(false);
  const [connection, setConnection] = useState(Boolean(socket?.connected));
  const [typing, setTyping] = useState(false);
  const [menu, setMenu] = useState<'options' | 'contact' | 'icebreakers' | 'message' | 'deleteMessage' | 'deleteChat' | ''>('');
  const [options, setOptions] = useState<ChatOptions>({ pinned: false, muted: false });
  const [contact, setContact] = useState<Contact>();
  const [contactBusy, setContactBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [changing, setChanging] = useState<Message>();
  const [reply, setReply] = useState<Message>();
  const [editing, setEditing] = useState<Message>();
  const [emoji, setEmoji] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [prompt, setPrompt] = useState(0);
  const [mode, setMode] = useState<'prompts' | 'game'>('prompts');
  const [zoom, setZoom] = useState<string>();
  const [confirmContact, setConfirmContact] = useState(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastTyping = useRef(0);
  const seen = useRef('');
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const queue = useRef(new Map<string, Outgoing>());
  const inflight = useRef(new Set<string>());
  const stick = useRef(true);
  const destroyed = useRef(false);
  const baseline = useRef(false);
  const cutoff = useRef<string | null>(null);

  const merge = useCallback((incoming: Message[]) => {
    setItems(list => [...new Map([...list, ...incoming].map(m => [m.clientId, m])).values()]
      .filter(message => message.pending || !cutoff.current || message.createdAt > cutoff.current)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  }, []);
  const mark = useCallback((last?: Message) => {
    if (!active || !last || last.senderId === me.id || last.pending || document.visibilityState !== 'visible' || seen.current === last.id) return;
    seen.current = last.id;
    void api(`/chats/${cid}/receipt`, 'PATCH', { messageId: last.id, read: true }).then(refreshed, () => { seen.current = ''; });
  }, [active, cid, me.id, refreshed]);
  const load = useCallback(async () => {
    try {
      const history = await api<History>(`/chats/${cid}/messages`);
      if (destroyed.current) return;
      if (history.clearedAt && (!cutoff.current || history.clearedAt > cutoff.current)) {
        cutoff.current = history.clearedAt;
        if (baseline.current) {
          queue.current.clear();
          setItems([]); setEditing(undefined); setReply(undefined); setPhoto(undefined); setDraft('');
        }
        setNext(history.next);
      }
      if (!baseline.current) { setNext(history.next); baseline.current = true; }
      setPeer(history.peer); setReceipt(history.receipt); setError('');
      merge(history.items);
      mark(history.items.findLast(m => m.senderId !== me.id));
    } catch (e) {
      if (destroyed.current) return;
      setError(errorMessage(e));
      if (e instanceof ApiError && e.status === 404) { setItems([]); setPeer(undefined); }
    } finally { if (!destroyed.current) setLoading(false); }
  }, [cid, merge, mark, me.id]);
  const refreshContact = useCallback(async () => {
    try { setContact(await api<Contact>(`/chats/${cid}/contact`)); } catch (e) { notice(errorMessage(e)); }
  }, [cid, notice]);
  useEffect(() => {
    destroyed.current = false;
    void load();
    void api<ChatOptions>(`/chats/${cid}`).then(setOptions, () => {});
    void api<Contact>(`/chats/${cid}/contact`).then(setContact, () => {});
    return () => { destroyed.current = true; if (typingTimer.current) clearTimeout(typingTimer.current); };
  }, [load, cid]);
  useEffect(() => { if (version > 0) void load(); }, [version, load]);
  useEffect(() => { if (active && !menu && !zoom) return backButton(close); }, [active, close, menu, zoom]);
  useEffect(() => { localStorage.setItem(draftKey, editing ? '' : draft); }, [draftKey, draft, editing]);
  useEffect(() => {
    const node = box.current;
    if (node && stick.current) node.scrollTop = node.scrollHeight;
  }, [items, typing, loading]);
  useEffect(() => {
    const visible = () => mark(items.findLast(m => m.senderId !== me.id));
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, [items, mark]);

  useEffect(() => {
    if (!socket) return;
    const incoming = (m: Message) => {
      if (m.conversationId !== cid) return;
      queue.current.delete(m.clientId); merge([m]); mark(m);
    };
    const status = (v: Receipt) => { if (v.conversationId === cid) setReceipt(v); };
    const connected = () => { setConnection(true); void load(); };
    const disconnected = () => setConnection(false);
    const typingEvent = (v: { conversationId: string }) => {
      if (v.conversationId !== cid) return;
      setTyping(true);
      clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => setTyping(false), 2500);
    };
    const contactEvent = (v: { conversationId: string }) => { if (v.conversationId === cid) void refreshContact(); };
    const cleared = (v: { conversationId: string }) => {
      if (v.conversationId !== cid) return;
      localStorage.removeItem(draftKey);
      close();
    };
    socket.on('chat-cleared', cleared);
    socket.on('message', incoming).on('receipt', status).on('typing', typingEvent).on('contact', contactEvent).on('connect', connected).on('disconnect', disconnected);
    setConnection(socket.connected);
    return () => {
      socket.off('chat-cleared', cleared);
      socket.off('message', incoming).off('receipt', status).off('typing', typingEvent).off('contact', contactEvent).off('connect', connected).off('disconnect', disconnected);
    };
  }, [socket, cid, merge, mark, load, refreshContact, close, draftKey]);

  function editDraft(text: string) {
    setDraft(text);
    if (Date.now() - lastTyping.current > 1600 && text && socket?.connected) {
      socket.emit('typing', cid); lastTyping.current = Date.now();
    }
  }
  async function deliver(payload: Outgoing) {
    if (inflight.current.has(payload.clientId)) return;
    inflight.current.add(payload.clientId);
    setItems(list => list.map(m => m.clientId === payload.clientId ? { ...m, pending: 'sending' } : m));
    try {
      const saved = await api<Message>(`/chats/${cid}/messages`, 'POST', payload);
      queue.current.delete(payload.clientId); merge([saved]); refreshed();
    } catch (e) {
      setItems(list => list.map(m => m.clientId === payload.clientId && m.pending ? { ...m, pending: 'failed' } : m));
      notice(errorMessage(e));
    } finally { inflight.current.delete(payload.clientId); }
  }
  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if ((!text && !photo && !editing) || uploading || !peer) return;
    tap();
    if (editing) {
      try { merge([await api<Message>(`/chats/${cid}/messages/${editing.id}`, 'PATCH', { text })]); setDraft(''); setEditing(undefined); }
      catch (e) { notice(errorMessage(e)); }
      return;
    }
    const payload: Outgoing = { text, clientId: crypto.randomUUID(), replyToId: reply?.id, assetId: photo?.id };
    queue.current.set(payload.clientId, payload);
    stick.current = true;
    merge([{
      id: payload.clientId, clientId: payload.clientId, conversationId: cid, senderId: me.id, text, createdAt: new Date().toISOString(),
      pending: 'sending', attachments: photo ? [photo] : [], replyTo: reply && { id: reply.id, text: reply.text || 'Фотография' },
    }]);
    setDraft(''); setPhoto(undefined); setReply(undefined); setEmoji(false);
    await deliver(payload);
  }
  async function earlier() {
    if (!next || paging) return;
    setPaging(true); stick.current = false;
    const oldHeight = box.current?.scrollHeight ?? 0;
    try {
      const page = await api<History>(`/chats/${cid}/messages?cursor=${next}`);
      merge(page.items); setNext(page.next);
      requestAnimationFrame(() => { if (box.current) box.current.scrollTop += box.current.scrollHeight - oldHeight; });
    } catch (e) { notice(errorMessage(e)); } finally { setPaging(false); }
  }
  async function attach(file?: File) {
    if (!file || uploading) return;
    setUploading(true);
    try { setPhoto(await upload(file, 'MESSAGE')); } catch (e) { notice(errorMessage(e)); }
    finally { setUploading(false); }
  }
  async function updateOptions(value: Partial<ChatOptions>) {
    try { setOptions(await api<ChatOptions>(`/chats/${cid}`, 'PATCH', value)); refreshed(); }
    catch (e) { notice(errorMessage(e)); }
  }
  async function exchange(action: 'request' | 'accept' | 'decline' | 'revoke') {
    setContactBusy(true);
    try { setContact(await api<Contact>(`/chats/${cid}/contact`, 'POST', { action })); setConfirmContact(false); }
    catch (e) { notice(errorMessage(e)); } finally { setContactBusy(false); }
  }
  async function removeMessage() {
    if (!changing || deleting) return;
    setDeleting(true);
    try { merge([await api<Message>(`/chats/${cid}/messages/${changing.id}`, 'DELETE')]); setMenu(''); refreshed(); }
    catch (e) { notice(errorMessage(e)); } finally { setDeleting(false); }
  }
  async function removeChat() {
    if (deleting) return;
    setDeleting(true);
    try {
      await api(`/chats/${cid}`, 'DELETE');
      localStorage.removeItem(draftKey);
      close(); refreshed(); notice('Диалог удалён у тебя');
    } catch (e) { notice(errorMessage(e)); } finally { setDeleting(false); }
  }
  function choosePrompt(text: string) { setDraft(text); setMenu(''); requestAnimationFrame(() => input.current?.focus()); }
  const common = peer?.interests.filter(tag => tag.common) ?? [];
  const prompts = [...starters, ...dailyQuestions, ...common.map(v => `У нас общий интерес — ${v.label.toLowerCase()}. Что тебе в нём особенно нравится?`)];
  if (loading) return <Skeleton />;
  if (error && !peer) return <Empty icon={MessageCircle} title="Диалог недоступен" description={error} action={<div className="inline-actions"><button className="secondary" onClick={close}>К чатам</button><button className="secondary" onClick={load}>Повторить</button></div>} />;
  if (!peer) return null;
  return <div className="section-page chat-room-page">
    <div className="surface chat-room">
      <header className="chat-header">
        <IconButton icon={ArrowLeft} label="К списку чатов" onClick={close} />
        <Avatar profile={peer} size={42} /><div><strong>{peer.firstName}</strong><small>{typing ? 'Печатает…' : peer.city}</small></div>
        <IconButton icon={Link2} label="Обмен Telegram-контактами" className={contact?.incoming ? 'has-indicator' : ''} onClick={() => { setMenu('contact'); void refreshContact(); }} />
        <IconButton icon={MoreHorizontal} label="Настройки диалога" onClick={() => setMenu('options')} />
      </header>
      {(!connection || error) && <div className="connection-status"><CircleAlert size={15} />{error || 'Переподключаемся к чату…'}</div>}
      <div className="message-history" ref={box} onScroll={() => { const node = box.current; if (node) stick.current = node.scrollHeight - node.scrollTop - node.clientHeight < 135; }}>
        {next && <button className="secondary history-more" disabled={paging} onClick={earlier}>{paging ? 'Загрузка…' : 'Более ранние сообщения'}</button>}
        {!items.length && <div className="icebreaker">
          <div className="empty-icon"><MessageCircle size={32} /><Sparkles size={14} /></div>
          <h2>Не знаешь, с чего начать?</h2><p>Выбери вопрос. Он появится в черновике сообщения.</p>
          <div className="chip-set">{[0, 1, 2].map(i => prompts[(prompt + i) % prompts.length]).map(text => <button className="chip" onClick={() => choosePrompt(text)} key={text}>{text}</button>)}</div>
          <div className="inline-actions"><button className="text-button" onClick={() => setPrompt(i => (i + 3) % prompts.length)}><RefreshCw size={16} />Другие вопросы</button><button className="text-button" onClick={() => setMenu('icebreakers')}><Sparkles size={16} />Узнай меня лучше</button></div>
        </div>}
        <AnimatePresence initial={false}>{items.map(item => {
          const own = item.senderId === me.id;
          const wasRead = Boolean(receipt.readAt && receipt.readAt >= item.createdAt);
          const wasDelivered = Boolean(receipt.deliveredAt && receipt.deliveredAt >= item.createdAt);
          const Status = item.pending === 'failed' ? CircleAlert : item.pending ? Clock3 : wasRead || wasDelivered ? CheckCheck : Check;
          return <motion.div key={item.clientId} className={`message-row ${own ? 'own' : ''}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .14 }}>
            <div className="message-bubble">
              {item.deletedAt ? <i>Сообщение удалено</i> : <>
                {item.replyTo && <blockquote>{item.replyTo.text}</blockquote>}
                {item.attachments.map(a => <button type="button" className="message-picture" onClick={() => setZoom(a.url)} key={a.id}><img src={a.url} alt="Фотография в сообщении" loading="lazy" /></button>)}
                {item.text && <div className="wrapped-text">{item.text}</div>}
              </>}
              <div className="message-time">{item.editedAt && !item.deletedAt && 'изм. '}{new Date(item.createdAt).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })} {own && <Status size={14} className={wasRead ? 'read-receipt' : ''} aria-label={item.pending === 'failed' ? 'Ошибка отправки' : item.pending ? 'Отправляется' : wasRead ? 'Прочитано' : wasDelivered ? 'Доставлено' : 'Отправлено'} />}</div>
            </div>
            {item.pending === 'failed' && <IconButton icon={RefreshCw} label="Отправить ещё раз" onClick={() => { const payload = queue.current.get(item.clientId); if (payload) void deliver(payload); }} />}
            {!item.pending && !item.deletedAt && <IconButton className="message-menu" icon={MoreHorizontal} label="Действия с сообщением" onClick={() => { setChanging(item); setMenu('message'); }} />}
          </motion.div>;
        })}</AnimatePresence>
        {typing && <div className="typing-dots" aria-label="Собеседник печатает"><i /><i /><i /></div>}
      </div>
      <form className="composer" onSubmit={send}>
        {(reply || editing || photo) && <div className="compose-context"><span>{editing ? 'Редактирование' : reply ? `Ответ · ${reply.text || 'Фотография'}` : 'Фотография прикреплена'}</span><IconButton icon={X} label="Убрать" onClick={() => { if (editing) setDraft(''); setEditing(undefined); setReply(undefined); if (photo) void api(`/media/${photo.id}`, 'DELETE').catch(() => {}); setPhoto(undefined); }} /></div>}
        {emoji && <div className="emoji-row">{emojis.map(e => <button key={e} type="button" onClick={() => editDraft(draft + e)}>{e}</button>)}</div>}
        <div className="composer-row">
          <label className="composer-file" aria-label="Прикрепить фотографию" title="Прикрепить фотографию">{uploading ? <Spinner /> : <ImagePlus size={21} />}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading || !!editing || !!photo} onChange={e => { void attach(e.target.files?.[0]); e.target.value = ''; }} /></label>
          <IconButton icon={Smile} label="Эмодзи" onClick={() => setEmoji(v => !v)} />
          <textarea ref={input} rows={1} maxLength={4000} value={draft} placeholder="Напиши сообщение…" aria-label="Сообщение" onChange={e => editDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
          <button className="send-button" disabled={uploading || (!draft.trim() && !photo && !editing)} aria-label={editing ? 'Сохранить сообщение' : 'Отправить сообщение'}>{editing ? <Check size={20} /> : <Send size={20} />}</button>
        </div>
      </form>
    </div>
    {zoom && <Sheet title="Фотография" close={() => setZoom(undefined)}><img className="viewer-photo" src={zoom} alt="Фотография в полном размере" /></Sheet>}
    {menu === 'options' && <Sheet title="Настройки диалога" close={() => setMenu('')}><div className="form-stack switches">
      <ToggleRow label="Закрепить диалог" checked={options.pinned} change={pinned => updateOptions({ pinned })} />
      <ToggleRow label="Отключить уведомления" checked={options.muted} change={muted => updateOptions({ muted })} />
      <button className="secondary" onClick={() => setMenu('contact')}><Link2 size={17} />Обменяться Telegram</button>
      <button className="secondary" onClick={() => setMenu('icebreakers')}><Sparkles size={17} />Темы для общения</button>
      <button className="danger" onClick={() => setMenu('deleteChat')}><Trash2 size={17} />Удалить диалог</button>
      <div className="inline-actions"><button className="text-button" onClick={() => { setMenu(''); safety('report', peer); }}><Flag size={17} />Пожаловаться</button><button className="text-button danger-text" onClick={() => { setMenu(''); safety('block', peer); }}><ShieldOff size={17} />Заблокировать</button></div>
    </div></Sheet>}
    {menu === 'message' && changing && <Sheet title="Сообщение" close={() => setMenu('')}><div className="form-stack">
      <button className="secondary" onClick={() => { setReply(changing); setEditing(undefined); setMenu(''); input.current?.focus(); }}><Reply size={17} />Ответить</button>
      {changing.senderId === me.id ? <><button className="secondary" onClick={() => { setEditing(changing); setDraft(changing.text); setReply(undefined); setMenu(''); input.current?.focus(); }}><Pencil size={17} />Редактировать</button>
        <button className="danger" onClick={() => setMenu('deleteMessage')}><Trash2 size={17} />Удалить сообщение</button></> : <button className="secondary" onClick={() => { setMenu(''); safety('report', peer, [changing.id]); }}><Flag size={17} />Пожаловаться на сообщение</button>}
    </div></Sheet>}
    {menu === 'deleteChat' && <Sheet title="Удалить диалог у себя" close={() => setMenu('')}>
      <div className="form-stack"><p>Диалог и его история исчезнут у тебя. У собеседника история сохранится. С новым сообщением диалог снова появится в списке.</p>
        <button className="danger" disabled={deleting} onClick={removeChat}>Удалить у себя</button>
      </div>
    </Sheet>}
    {menu === 'deleteMessage' && changing && <Sheet title="Удалить сообщение у всех" close={() => setMenu('')}>
      <div className="form-stack"><p>Текст и фото этого сообщения исчезнут в обеих версиях диалога.</p>
        <button className="danger" disabled={deleting} onClick={removeMessage}>Удалить у всех</button>
      </div>
    </Sheet>}
    {menu === 'contact' && <Sheet title="Поделиться Telegram" close={() => { setConfirmContact(false); setMenu(''); }}><div className="form-stack">
      <div className="welcome-tile"><Link2 /><div><b>Вы решаете, когда поделиться</b><p>После раскрытия контакта собеседник сможет его сохранить.</p></div></div>
      {contact?.username && <button className="primary" onClick={() => telegramLink(contact.username!)}>Открыть в Telegram · @{contact.username}</button>}
      {contact?.shared ? <button className="secondary" disabled={contactBusy} onClick={() => exchange('revoke')}>Скрыть обменянный контакт</button> : contact?.incoming ? <>
        <p>{peer.firstName} предлагает обменяться контактами.</p><div className="inline-actions"><button className="primary" disabled={contactBusy} onClick={() => exchange('accept')}>Согласен поделиться</button><button className="secondary" disabled={contactBusy} onClick={() => exchange('decline')}>Отклонить</button></div>
      </> : contact?.outgoing ? <><p>Ожидаем согласия собеседника.</p><button className="secondary" disabled={contactBusy} onClick={() => exchange('revoke')}>Отозвать запрос</button></> : contact && <>
        <label className="check-label"><input type="checkbox" checked={confirmContact} onChange={e => setConfirmContact(e.target.checked)} />Я согласен раскрыть username после взаимного подтверждения</label>
        <button className="primary" disabled={contactBusy || !confirmContact} onClick={() => exchange('request')}>Запросить обмен</button>
      </>}
    </div></Sheet>}
    {menu === 'icebreakers' && <Sheet title="Темы для общения" close={() => setMenu('')}><div className="form-stack">
      <div className="discovery-tabs"><button className={mode === 'prompts' ? 'active' : ''} onClick={() => setMode('prompts')}>Темы</button><button className={mode === 'game' ? 'active' : ''} onClick={() => setMode('game')}>Узнай меня лучше</button></div>
      {mode === 'game' && <p className="subtle">Задайте друг другу вопрос и отвечайте по очереди.</p>}
      <div className="welcome-tile"><Heart /><div><b>{mode === 'game' ? turnQuestions[prompt % turnQuestions.length] : prompts[prompt % prompts.length]}</b></div></div>
      <div className="sheet-footer"><button className="secondary" onClick={() => setPrompt(p => p + 1)}>Следующий</button><button className="primary" onClick={() => choosePrompt(mode === 'game' ? turnQuestions[prompt % turnQuestions.length] : prompts[prompt % prompts.length])}>В черновик</button></div>
    </div></Sheet>}
  </div>;
}
