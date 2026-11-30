import { useEffect, useState, type FormEvent } from 'react';
import { motion } from 'framer-motion';
import { Bug, CircleHelp, ImagePlus, Lightbulb, X } from 'lucide-react';
import { api, errorMessage, upload } from './api';
import type { Notice } from './discover';
import { tap } from './telegram';
import type { Ticket } from './types';
import { IconButton, Spinner } from './ui';

const kinds = [['QUESTION', 'Вопрос', CircleHelp], ['BUG', 'Баг', Bug], ['IDEA', 'Идея', Lightbulb]] as const;
export const ticketNames = { QUESTION: 'Вопрос', BUG: 'Баг', IDEA: 'Идея' };

export function SupportFeedback({ forFeedback, notice }: { forFeedback: boolean; notice: Notice }) {
  const [kind, setKind] = useState<Ticket['kind']>(forFeedback ? 'BUG' : 'QUESTION');
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [text, setText] = useState('');
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState('');
  const [assetId, setAssetId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    void api<Ticket[]>('/support').then(rows => { if (active) { setTickets(rows); setError(''); } })
      .catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [reload]);
  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function replace(next?: File) {
    if (next && (!['image/jpeg', 'image/png', 'image/webp'].includes(next.type) || next.size > 12 * 1024 * 1024)) {
      notice('Выбери изображение JPEG, PNG или WebP размером до 12 МБ');
      return;
    }
    if (assetId) void api(`/media/${assetId}`, 'DELETE').catch(() => {});
    setAssetId(undefined);
    setFile(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || text.trim().length < 5) return;
    setBusy(true);
    try {
      const photo = assetId ?? (file ? (await upload(file, 'SUPPORT')).id : undefined);
      if (photo) setAssetId(photo);
      const ticket = await api<Ticket>('/support', 'POST', { kind, text, assetId: photo });
      setTickets(current => [ticket, ...current]);
      setText(''); setFile(undefined); setAssetId(undefined);
      notice('Обращение принято');
    } catch (e) { notice(errorMessage(e)); } finally { setBusy(false); }
  }

  return <div className="form-stack">
    <form className="form-stack" onSubmit={submit}>
      <div className="field-group"><span className="field-label">Тип обращения</span>
        <div className="feedback-segments">{kinds.map(([value, label, Icon]) =>
          <button key={value} type="button" aria-pressed={kind === value} disabled={busy}
            onClick={() => { tap(); setKind(value); }}>
            {kind === value && <motion.span layoutId="feedback-type" className="feedback-segment-active" transition={{ type: 'spring', stiffness: 410, damping: 35 }} />}
            <Icon size={15} />{label}
          </button>)}</div>
      </div>
      <label>{kind === 'BUG' ? 'Что случилось?' : kind === 'IDEA' ? 'Что предлагаешь?' : 'Чем помочь?'}
        <textarea value={text} onChange={event => setText(event.target.value)} placeholder={kind === 'BUG' ? 'Что ты делал и что произошло?' : kind === 'IDEA' ? 'Что добавить или изменить?' : 'Опиши свой вопрос'}
          rows={4} minLength={5} maxLength={2000} disabled={busy} required />
      </label>
      <div className="field-group">
        <span className="field-label">Скриншот или фото · необязательно</span>
        {preview ? <div className="feedback-photo"><img src={preview} alt="Выбранный скриншот" />
          <IconButton icon={X} label="Убрать скриншот" disabled={busy} onClick={() => replace()} /></div>
          : <label className="feedback-attach"><ImagePlus size={23} /><span>Добавить</span>
            <input type="file" aria-label="Добавить скриншот" accept="image/jpeg,image/png,image/webp" disabled={busy}
              onChange={event => { if (event.target.files?.[0]) replace(event.target.files[0]); }} />
          </label>}
      </div>
      <button className="primary" disabled={busy || text.trim().length < 5}>{busy ? <Spinner /> : 'Отправить обращение'}</button>
    </form>
    {error && <div className="form-stack"><p>{error}</p><button className="secondary" onClick={() => setReload(n => n + 1)}>Обновить историю</button></div>}
    {tickets.length > 0 && <h3>Мои обращения</h3>}
    {tickets.map(ticket => <article className="ticket" key={ticket.id}>
      <small>{ticketNames[ticket.kind]} · {new Date(ticket.createdAt).toLocaleDateString('ru')}</small>
      <p className="wrapped-text">{ticket.text}</p>
      {ticket.assetId && <img className="feedback-history-photo" src={`/api/media/${ticket.assetId}?small=1`} loading="lazy" alt="Скриншот обращения" />}
      <b>{ticket.reply ? 'Ответ поддержки' : 'Ожидает ответа'}</b>
      {ticket.reply && <p className="wrapped-text">{ticket.reply}</p>}
    </article>)}
  </div>;
}
