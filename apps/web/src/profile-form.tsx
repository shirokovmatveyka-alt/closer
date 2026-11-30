import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Check, Heart, MapPin, Sparkles } from 'lucide-react';
import brand from '../../../config/brand.json';
import { genders, goals, privacy, rules, termsVersion, traits } from '../../../config/catalog';
import { api, errorMessage } from './api';
import { Avatar, Brand, Chips, Empty, Heading, PhotoEditor, Spinner } from './ui';
import { PreferencesFields } from './preferences';
import type { Me, Tag } from './types';
import { tap } from './telegram';

const steps = ['Привет!', 'Как тебя зовут?', 'Когда твой день рождения?', 'Как ты себя определяешь?', 'Где ты живёшь?', 'Что ты ищешь?', 'Кого хочешь встретить?', 'Что тебе интересно?', 'Расскажи о себе', 'Добавь фотографии', 'Твоя анкета', 'Правила и согласие'];
const instructions = ['Новые знакомства в твоём темпе.', 'Это имя увидят в твоей анкете.', 'В Closer можно знакомиться с 18 лет.', '', 'Для поиска нужен только город.', 'Можно выбрать несколько целей.', 'Эти настройки можно изменить в любой момент.', 'Общие интересы помогают начать разговор.', 'Пара фраз сделают анкету живее.', 'До шести фотографий. Первая будет главной.', 'Так тебя увидят другие пользователи.', 'Последний шаг перед публикацией.'];
function initial(me: Me) {
  const p = me.profile;
  return {
    firstName: p?.firstName ?? me.firstName, lastName: p?.lastName ?? me.lastName, birthDate: p?.birthDate ?? '',
    gender: p?.gender ?? '', city: p?.city ?? '', country: p?.country ?? '', goals: p?.goals ?? [],
    traits: p?.traits ?? [], bio: p?.bio ?? '', mood: p?.mood ?? '', format: p?.format ?? '',
    tags: p?.interests.map(tag => tag.id) ?? [], photos: p?.photos ?? [], preferences: me.preferences,
    adult: !!p, consent: false,
  };
}
type Draft = ReturnType<typeof initial>;

export function ProfileForm({ me, tags, saved, notice, close, retry }: {
  me: Me; tags: Tag[]; saved: (value: Me) => void; notice: (text: string) => void; close?: () => void; retry: () => void;
}) {
  const [draft, setDraft] = useState(() => initial(me));
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const editing = Boolean(me.profile);
  function set<K extends keyof Draft>(key: K, value: Draft[K]) { setDraft(d => ({ ...d, [key]: value })); }
  function issue(current: number) {
    if (current === 1 && !draft.firstName.trim()) return 'Укажи имя';
    if (current === 2) {
      const now = new Date();
      const [year, month, day] = draft.birthDate.split('-').map(Number);
      const before = now.getUTCMonth() + 1 < month || (now.getUTCMonth() + 1 === month && now.getUTCDate() < day);
      const age = now.getUTCFullYear() - year - Number(before);
      if (!draft.birthDate || !draft.adult || age < 18 || age > 120) return 'Проверь дату рождения и подтверди возраст 18+';
    }
    if (current === 3 && !draft.gender) return 'Выбери вариант';
    if (current === 4 && !draft.city.trim()) return 'Укажи город';
    if (current === 5 && !draft.goals.length) return 'Выбери хотя бы одну цель';
    if (current === 6 && (draft.preferences.minAge < 18 || draft.preferences.maxAge < draft.preferences.minAge || draft.preferences.maxAge > 120)) return 'Проверь возрастной диапазон';
    if (current === 9 && !draft.photos.length) return 'Добавь хотя бы одну фотографию';
    if (current === 11 && !editing && !draft.consent) return 'Прими правила и политику конфиденциальности';
    return '';
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const error = editing ? steps.map((_, i) => issue(i)).find(Boolean) : issue(step);
    if (error) { notice(error); return; }
    if (!editing && step < steps.length - 1) { tap(); setStep(step + 1); return; }
    setBusy(true);
    try {
      const { tags: interestIds, photos, adult, consent, ...fields } = draft;
      const value = await api<Me>('/profile', 'PUT', {
        ...fields, interestIds, photoIds: photos.map(p => p.id), ...(!editing && { confirmedAdult: adult, termsVersion: consent ? termsVersion : undefined }),
      });
      saved(value);
    } catch (e) { notice(errorMessage(e)); } finally { setBusy(false); }
  }
  if (!me.username) return <main className="onboarding"><Brand /><Empty icon={Heart} title="Добавь имя пользователя в Telegram"
    description="Открой настройки Telegram, создай username, затем закрой и снова открой Closer. Контакт будет виден только после взаимной симпатии или принятой дружбы согласно твоим настройкам."
    action={<button className="secondary" onClick={retry}>Проверить снова</button>} /></main>;
  const fields: Record<number, React.ReactNode> = {
    0: <div className="welcome-tile"><Sparkles size={28} /><div><b>{brand.tagline}</b><p>Дружба, прогулки, переписка или что-то большее. Выбери то, что комфортно тебе.</p></div></div>,
    1: <div className="field-pair"><label>Имя<input maxLength={48} value={draft.firstName} onChange={e => set('firstName', e.target.value)} autoComplete="given-name" /></label><label>Фамилия<input maxLength={60} value={draft.lastName} onChange={e => set('lastName', e.target.value)} autoComplete="family-name" /></label></div>,
    2: <div className="form-stack"><label>Дата рождения<input aria-label="Дата рождения" type="date" value={draft.birthDate} onChange={e => set('birthDate', e.target.value)} /></label><label className="check-label"><input type="checkbox" checked={draft.adult} onChange={e => set('adult', e.target.checked)} />Мне исполнилось 18 лет</label></div>,
    3: <Chips values={genders.map(label => ({ id: label, label }))} selected={[draft.gender]} change={v => set('gender', v.at(-1) ?? '')} />,
    4: <div className="field-pair"><label>Город<input placeholder="Например, Казань" value={draft.city} maxLength={90} onChange={e => set('city', e.target.value)} /></label><label>Страна<input value={draft.country} maxLength={90} onChange={e => set('country', e.target.value)} /></label></div>,
    5: <Chips values={goals.map(label => ({ id: label, label }))} selected={draft.goals} change={v => set('goals', v)} />,
    6: <PreferencesFields value={draft.preferences} change={v => set('preferences', v)} tags={tags} />,
    7: <Chips values={tags} selected={draft.tags} change={v => set('tags', v)} />,
    8: <div className="form-stack"><label>О себе<textarea maxLength={1200} rows={4} placeholder="Чем любишь заниматься в свободное время?" value={draft.bio} onChange={e => set('bio', e.target.value)} /></label>
      <div className="field-pair"><label>Настроение<input maxLength={40} value={draft.mood} onChange={e => set('mood', e.target.value)} /></label><label>Формат общения<select value={draft.format} onChange={e => set('format', e.target.value)}><option value="">Любой формат</option><option>Переписка</option><option>Голосовые</option><option>Встречи</option></select></label></div>
      <Chips values={traits.map(label => ({ id: label, label }))} selected={draft.traits} change={v => set('traits', v)} />
    </div>,
    9: <PhotoEditor photos={draft.photos} change={v => set('photos', v)} notice={notice} />,
    10: <div className="preview-tile"><Avatar profile={{ firstName: draft.firstName, photos: draft.photos }} size={88} /><h3>{draft.firstName} {draft.lastName}</h3><span><MapPin size={15} />{draft.city}</span><p>{draft.bio}</p><div className="chip-set">{draft.goals.map(goal => <span className="chip selected" key={goal}>{goal}</span>)}</div></div>,
    11: <div className="form-stack"><details open><summary>Правила сообщества</summary><p>{rules}</p></details><details><summary>Политика конфиденциальности</summary><p>{privacy}</p></details>
      <label className="check-label"><input type="checkbox" checked={draft.consent} onChange={e => set('consent', e.target.checked)} />Я принимаю правила сообщества и политику конфиденциальности</label></div>,
  };
  return <main className={editing ? 'editor' : 'onboarding'}>
    {editing ? <Heading title="Редактировать анкету" action={<button className="secondary" onClick={close}><ArrowLeft size={16} /> Назад</button>} /> : <div className="onboard-brand"><Brand /><span>18+</span></div>}
    <form onSubmit={submit} className={`surface form-stack ${editing ? 'editor-form' : 'onboard-card'}`}>
      {editing ? [1, 2, 3, 4, 5, 7, 8, 9].map(i => <section className="form-stack edit-group" key={i}><h2>{steps[i]}</h2>{fields[i]}</section>) : <>
        <div className="onboard-progress"><span>Шаг {step + 1} из {steps.length}</span><div><motion.i animate={{ width: `${(step + 1) / steps.length * 100}%` }} /></div></div>
        <AnimatePresence mode="wait" initial={false}><motion.section className="form-stack" key={step} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: .15 }}>
          <div className="onboard-title"><h1>{steps[step]}</h1>{instructions[step] && <p>{instructions[step]}</p>}</div>
          {fields[step]}
        </motion.section></AnimatePresence>
      </>}
      <div className="sheet-footer">
        {!editing && step > 0 && <button className="secondary" type="button" onClick={() => setStep(step - 1)}><ArrowLeft size={17} />Назад</button>}
        <button className="primary" disabled={busy}>{busy ? <Spinner /> : editing ? <><Check size={17} />Сохранить</> : step === 11 ? 'Опубликовать анкету' : <>{step === 0 ? 'Начать' : 'Продолжить'}<ArrowRight size={17} /></>}</button>
      </div>
    </form>
  </main>;
}
