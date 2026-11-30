import { useState } from 'react';
import { genders, goals } from '../../../config/catalog';
import { Chips, Sheet, ToggleRow } from './ui';
import { api, errorMessage } from './api';
import type { Preferences, Tag } from './types';

export function PreferencesFields({ value, change, tags }: { value: Preferences; change: (next: Preferences) => void; tags: Tag[] }) {
  const set = <K extends keyof Preferences>(key: K, v: Preferences[K]) => change({ ...value, [key]: v });
  return <div className="form-stack">
    <div className="field-group"><h3>Возраст</h3><div className="field-pair">
      <label>От<input type="number" min="18" max="120" value={value.minAge || ''} onChange={e => set('minAge', Number(e.target.value))} /></label>
      <label>До<input type="number" min="18" max="120" value={value.maxAge || ''} onChange={e => set('maxAge', Number(e.target.value))} /></label>
    </div></div>
    <div className="field-group"><h3>Кого хочешь встретить?</h3><Chips values={genders.map(label => ({ id: label, label }))} selected={value.genders} change={v => set('genders', v)} /></div>
    <div className="field-pair"><label>Город<input value={value.city} onChange={e => set('city', e.target.value)} placeholder="Любой город" maxLength={90} /></label><label>Страна<input value={value.country} maxLength={90} onChange={e => set('country', e.target.value)} placeholder="Любая страна" /></label></div>
    <div className="field-group"><h3>Цели знакомства</h3><Chips values={goals.map(label => ({ id: label, label }))} selected={value.goals} change={v => set('goals', v)} /></div>
    <div className="field-group"><h3>Интересы</h3><Chips values={tags} selected={value.interestIds} change={v => set('interestIds', v)} /></div>
    <div className="field-group switches">
      <ToggleRow label="Недавно активные" checked={value.recent} change={v => set('recent', v)} />
      <ToggleRow label="Только с фотографиями" checked={value.photosOnly} change={v => set('photosOnly', v)} />
      <ToggleRow label="Только дружба" checked={value.friendsOnly} change={v => set('friendsOnly', v)} />
    </div>
  </div>;
}
export function Filters({ value, tags, close, saved, notice }: { value: Preferences; tags: Tag[]; close: () => void; saved: (value: Preferences) => void; notice: (text: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try { saved(await api<Preferences>('/preferences', 'PUT', draft)); close(); }
    catch (e) { notice(errorMessage(e)); } finally { setBusy(false); }
  }
  return <Sheet title="Фильтры поиска" close={close} wide><form className="form-stack" onSubmit={submit}>
    <PreferencesFields value={draft} change={setDraft} tags={tags} />
    <div className="sheet-footer"><button type="button" className="secondary" onClick={() => setDraft({ minAge: 18, maxAge: 99, genders: [], city: '', country: '', goals: [], photosOnly: true, recent: false, friendsOnly: false, interestIds: [] })}>Сбросить</button>
      <button className="primary" disabled={busy}>{busy ? 'Сохраняем…' : 'Показать анкеты'}</button></div>
  </form></Sheet>;
}
