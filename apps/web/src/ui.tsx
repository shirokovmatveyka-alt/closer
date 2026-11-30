import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Check, ChevronDown, Heart, ImagePlus, LoaderCircle, Sparkles, X, type LucideIcon } from 'lucide-react';
import brand from '../../../config/brand.json';
import { errorMessage, upload } from './api';
import { backButton, tap } from './telegram';
import type { Card, Photo } from './types';

export function Brand({ slogan = true }: { slogan?: boolean }) {
  return <div className="brand"><img src={brand.logoPath} alt="" width="42" height="42" /><div><b>{brand.name}</b>{slogan && <span>{brand.tagline}</span>}</div></div>;
}

const phrases = [
  'Твой человек может быть ближе, чем кажется', 'Иногда всё начинается с простого привет',
  'Новые знакомства — новые истории', 'Здесь можно быть собой', 'Найди тех, с кем комфортно молчать и интересно говорить',
];
export function Splash({ error, retry }: { error?: string; retry?: () => void }) {
  const [phrase, setPhrase] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setPhrase(p => (p + 1) % phrases.length), 3700);
    return () => clearInterval(timer);
  }, []);
  return <main className="splash"><div className="splash-glow" /><div className="splash-content">
    <div className="splash-mark"><Sparkles className="splash-spark" /><Heart className="splash-heart" /><motion.img initial={{ scale: .85 }} animate={{ scale: 1 }} src={brand.logoPath} alt="" /></div>
    <motion.h1 initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>{brand.name}</motion.h1>
    <b>{brand.tagline}</b>
    <motion.p key={phrase} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>{error || phrases[phrase]}</motion.p>
    {error ? <button className="primary" onClick={retry}>Повторить попытку</button> : <div className="loading-track" role="status" aria-label="Загрузка"><span /></div>}
  </div></main>;
}

export function Spinner() { return <LoaderCircle className="spinner" size={21} aria-label="Загрузка" />; }
export function Skeleton() { return <div className="skeleton" role="status" aria-label="Загрузка" />; }
export function Empty({ icon: Icon, title, description, action }: { icon: LucideIcon; title: string; description?: string; action?: ReactNode }) {
  return <motion.div className="empty surface" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
    <div className="empty-icon"><Icon size={34} strokeWidth={1.6} /><Sparkles size={15} /></div>
    <h2>{title}</h2>{description && <p>{description}</p>}{action}
  </motion.div>;
}

export function Avatar({ profile, size = 42 }: { profile?: Pick<Card, 'firstName' | 'photos'> | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  const url = profile?.photos[0]?.thumbnail;
  useEffect(() => setFailed(false), [url]);
  return <span className="avatar" style={{ width: size, height: size }}>
    {url && !failed ? <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} /> : profile?.firstName?.at(0)?.toUpperCase() ?? '•'}
  </span>;
}
export function Heading({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{action}</header>;
}
export function IconButton({ icon: Icon, label, onClick, className = '', disabled = false }: { icon: LucideIcon; label: string; onClick: () => void; className?: string; disabled?: boolean }) {
  return <motion.button type="button" whileTap={{ scale: .92 }} className={`icon-button ${className}`} onClick={onClick} disabled={disabled} aria-label={label} title={label}><Icon size={20} strokeWidth={1.9} /></motion.button>;
}
export function Toggle({ checked, label, onChange }: { checked: boolean; label: string; onChange: (next: boolean) => void }) {
  return <button type="button" className="toggle" role="switch" aria-checked={checked} aria-label={label} onClick={() => { tap(); onChange(!checked); }}><span /></button>;
}
export function ToggleRow({ label, hint, checked, change }: { label: string; hint?: string; checked: boolean; change: (next: boolean) => void }) {
  return <div className="toggle-row"><div><strong>{label}</strong>{hint && <small>{hint}</small>}</div><Toggle label={label} checked={checked} onChange={change} /></div>;
}
export function Chips({ values, selected, change }: { values: { id: string; label: string; emoji?: string }[]; selected: string[]; change: (next: string[]) => void }) {
  return <div className="chip-set">{values.map(v => <motion.button whileTap={{ scale: .96 }} type="button" key={v.id} className={`chip ${selected.includes(v.id) ? 'selected' : ''}`} aria-pressed={selected.includes(v.id)}
    onClick={() => { tap(); change(selected.includes(v.id) ? selected.filter(id => id !== v.id) : [...selected, v.id]); }}>{v.emoji && <span aria-hidden="true">{v.emoji}</span>}{v.label}</motion.button>)}</div>;
}

export function Sheet({ title, close, children, wide = false, fullscreen = false }: { title: string; close: () => void; children: ReactNode; wide?: boolean; fullscreen?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(close);
  const [closing, setClosing] = useState(false);
  const dismiss = useCallback(() => setClosing(true), []);
  closeRef.current = close;
  useLayoutEffect(() => {
    const element = dialog.current!;
    const trigger = document.activeElement;
    element.showModal();
    const releaseBack = backButton(dismiss);
    return () => {
      element.close();
      releaseBack();
      if (document.activeElement === document.body && trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, [dismiss]);
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => closeRef.current(), window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160);
    return () => clearTimeout(timer);
  }, [closing]);
  return createPortal(<dialog ref={dialog} className={`sheet-dialog ${wide ? 'wide' : ''} ${fullscreen ? 'fullscreen' : ''}`} aria-label={title}
    data-closing={closing || undefined}
    onCancel={ev => { ev.preventDefault(); ev.stopPropagation(); dismiss(); }}
    onClick={ev => { if (ev.currentTarget === ev.target) dismiss(); }}>
    <div className="sheet-inner">
      <motion.div className="sheet-handle" drag="y" dragConstraints={{ top: 0, bottom: 0 }} onDragEnd={(_, i) => { if (i.offset.y > 65) dismiss(); }} />
      <div className="sheet-title"><h2>{title}</h2><IconButton icon={X} label="Закрыть" onClick={dismiss} /></div>
      {children}
    </div>
  </dialog>, document.body);
}

export function ChoiceField({ label, value, options, change, placeholder = 'Выбрать' }: {
  label: string; value: string; options: readonly { value: string; label: string }[];
  change: (value: string) => void; placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const valueId = useId();
  const selected = options.find(option => option.value === value);
  return <div className="choice-field">
    <span className="field-label">{label}</span>
    <button type="button" className="field-trigger" aria-label={label} aria-describedby={valueId} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { tap(); setOpen(true); }}>
      <span id={valueId} className={selected ? '' : 'subtle'}>{selected?.label ?? placeholder}</span><ChevronDown size={17} />
    </button>
    {open && <Sheet title={label} close={() => setOpen(false)}><div className="choice-options">
      {options.map(option => <button type="button" className="choice-option" aria-pressed={value === option.value} key={option.value}
        onClick={() => { tap(); change(option.value); setOpen(false); }}>
        {option.label}{value === option.value && <Check size={18} />}
      </button>)}
    </div></Sheet>}
  </div>;
}

export function PhotoEditor({ photos, change, notice }: { photos: Photo[]; change: (next: Photo[]) => void; notice: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  async function add(file?: File) {
    if (!file || busy || photos.length >= 6) return;
    setBusy(true);
    try { change([...photos, await upload(file, 'PROFILE')]); } catch (e) { notice(errorMessage(e)); }
    finally { setBusy(false); }
  }
  function move(i: number, next: number) {
    const value = [...photos];
    const [item] = value.splice(i, 1);
    value.splice(next, 0, item);
    change(value);
  }
  return <div className="photo-editor">{photos.map((photo, i) => <div className="photo-tile" key={photo.id}>
    <img src={photo.thumbnail} alt={i === 0 ? 'Главная фотография' : `Фотография ${i + 1}`} />
    {i === 0 && <span className="photo-main">Главная</span>}
    {photo.status && photo.status !== 'APPROVED' && <span className="photo-status">{photo.status === 'PENDING' ? 'На проверке' : 'Отклонена'}</span>}
    <div className="photo-edit-tools">
      {i > 0 && <IconButton icon={ArrowLeft} label="Переместить влево" onClick={() => move(i, i - 1)} />}
      {i < photos.length - 1 && <IconButton icon={ArrowRight} label="Переместить вправо" onClick={() => move(i, i + 1)} />}
      <IconButton icon={X} label="Убрать фотографию" onClick={() => change(photos.filter(p => p.id !== photo.id))} />
    </div>
    {i > 0 && <button className="photo-make-main" type="button" onClick={() => move(i, 0)}>Сделать главной</button>}
  </div>)}
    {photos.length < 6 && <label className="photo-add">{busy ? <Spinner /> : <ImagePlus />}<span>{busy ? 'Загрузка' : 'Добавить фото'}</span><input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={ev => { void add(ev.target.files?.[0]); ev.target.value = ''; }} /></label>}
  </div>;
}

export function Feedback({ message }: { message: string }) {
  const [dialog, setDialog] = useState<HTMLDialogElement>();
  useLayoutEffect(() => {
    if (!message) return;
    const update = () => setDialog([...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    return () => observer.disconnect();
  }, [message]);
  const content = <div className="toast-slot" role="status" aria-live="polite">{message && <motion.div className="toast" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>{message}</motion.div>}</div>;
  return message && dialog ? createPortal(content, dialog) : content;
}
