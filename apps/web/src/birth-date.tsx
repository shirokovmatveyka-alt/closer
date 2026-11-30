import { useId, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { tap } from './telegram';
import { IconButton, Sheet } from './ui';

const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const utcDate = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day));
const monthFormat = new Intl.DateTimeFormat('ru', { month: 'long', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat('ru', { dateStyle: 'long', timeZone: 'UTC' });
const weeks = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function bounds(today: Date) {
  const month = today.getUTCMonth();
  const year = today.getUTCFullYear();
  function birthday(year: number) {
    return utcDate(year, month, Math.min(today.getUTCDate(), utcDate(year, month + 1, 0).getUTCDate()));
  }
  const first = birthday(year - 121);
  first.setUTCDate(first.getUTCDate() + 1);
  return { first, last: birthday(year - 18) };
}

export function validBirthDate(iso: string, today = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const date = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(+date) || isoDate(date) !== iso) return false;
  const { first, last } = bounds(today);
  return date >= first && date <= last;
}

const display = (iso: string) => iso.split('-').reverse().join('.');

export function BirthDateField({ value, change }: { value: string; change: (value: string) => void }) {
  const hint = useId();
  const [entry, setEntry] = useState(() => display(value));
  const [open, setOpen] = useState(false);
  function typeDate(text: string) {
    const digits = text.replace(/\D/g, '').slice(0, 8);
    const parts = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)];
    setEntry(parts.filter(Boolean).join('.'));
    change(digits.length === 8 ? parts.reverse().join('-') : '');
  }
  return <div className="birth-field">
    <div className="birth-entry">
      <label>Дата рождения<input placeholder="ДД.ММ.ГГГГ" inputMode="numeric" autoComplete="bday" aria-describedby={hint}
        value={entry} onChange={event => typeDate(event.target.value)} /></label>
      <button type="button" className="secondary calendar-trigger" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => { tap(); setOpen(true); }}><CalendarDays size={19} />Календарь</button>
    </div>
    <small id={hint} className="subtle">Введи дату вручную или выбери её в календаре</small>
    {open && <BirthCalendar value={value} close={() => setOpen(false)} choose={date => {
      setEntry(display(date));
      change(date);
      setOpen(false);
    }} />}
  </div>;
}

function BirthCalendar({ value, close, choose }: { value: string; close: () => void; choose: (value: string) => void }) {
  const [today] = useState(() => new Date());
  const { first, last } = bounds(today);
  const existing = validBirthDate(value, today);
  const initial = existing ? new Date(value + 'T00:00:00Z') : utcDate(today.getUTCFullYear() - 25, today.getUTCMonth(), 1);
  const [cursor, setCursor] = useState(() => initial.getUTCFullYear() * 12 + initial.getUTCMonth());
  const [chosen, setChosen] = useState(existing ? value : '');
  const [view, setView] = useState<'days' | 'months' | 'years'>('days');
  const year = Math.floor(cursor / 12);
  const month = cursor % 12;
  const offset = (utcDate(year, month, 1).getUTCDay() + 6) % 7;
  const days = utcDate(year, month + 1, 0).getUTCDate();
  const min = first.getUTCFullYear() * 12 + first.getUTCMonth();
  const max = last.getUTCFullYear() * 12 + last.getUTCMonth();
  const changeView = (next: typeof view) => { tap(); setView(next); };

  return <Sheet title="Дата рождения" close={close}>
    <div className="birth-calendar">
      <div className="calendar-toolbar">
        <IconButton icon={ChevronLeft} label="Предыдущий месяц" disabled={cursor === min || view !== 'days'} onClick={() => setCursor(cursor - 1)} />
        <div>
          <button type="button" className="calendar-period" aria-expanded={view === 'months'} aria-label="Выбрать месяц"
            onClick={() => changeView(view === 'months' ? 'days' : 'months')}>{monthFormat.format(utcDate(year, month, 1))}<ChevronDown size={14} /></button>
          <button type="button" className="calendar-period" aria-expanded={view === 'years'} aria-label="Выбрать год"
            onClick={() => changeView(view === 'years' ? 'days' : 'years')}>{year}<ChevronDown size={14} /></button>
        </div>
        <IconButton icon={ChevronRight} label="Следующий месяц" disabled={cursor === max || view !== 'days'} onClick={() => setCursor(cursor + 1)} />
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={view === 'days' ? cursor : view} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: .13 }}>
          {view === 'days' && <>
            <div className="calendar-week" aria-hidden="true">{weeks.map(day => <span key={day}>{day}</span>)}</div>
            <div className="calendar-days">
              {Array.from({ length: offset }, (_, index) => <span key={`empty-${index}`} />)}
              {Array.from({ length: days }, (_, index) => {
                const date = utcDate(year, month, index + 1);
                const iso = isoDate(date);
                return <button type="button" key={iso} disabled={date < first || date > last} aria-label={dayFormat.format(date)}
                  aria-pressed={chosen === iso} onClick={() => { tap(); setChosen(iso); }}>{index + 1}</button>;
              })}
            </div>
          </>}
          {view === 'months' && <div className="calendar-options">
            {Array.from({ length: 12 }, (_, index) => {
              const position = year * 12 + index;
              return <button type="button" key={index} disabled={position < min || position > max} aria-pressed={month === index}
                onClick={() => { setCursor(position); changeView('days'); }}>{monthFormat.format(utcDate(year, index, 1))}</button>;
            })}
          </div>}
          {view === 'years' && <div className="calendar-options calendar-years" aria-label="Годы">
            {Array.from({ length: last.getUTCFullYear() - first.getUTCFullYear() + 1 }, (_, index) => {
              const option = last.getUTCFullYear() - index;
              return <button type="button" key={option} aria-pressed={option === year}
                ref={option === year ? element => element?.scrollIntoView({ block: 'nearest' }) : undefined}
                onClick={() => { setCursor(Math.min(max, Math.max(min, option * 12 + month))); changeView('months'); }}>{option}</button>;
            })}
          </div>}
        </motion.div>
      </AnimatePresence>
      <div className="sheet-footer"><button type="button" className="secondary" onClick={close}>Отмена</button>
        <button type="button" className="primary" disabled={!chosen} onClick={() => { tap(); choose(chosen); }}>Выбрать дату</button>
      </div>
    </div>
  </Sheet>;
}
