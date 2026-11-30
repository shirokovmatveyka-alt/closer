import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Bell, ChevronDown, ChevronRight, CircleHelp, EyeOff, FileText, MessageSquarePlus, Moon, Settings2, ShieldCheck, type LucideIcon } from 'lucide-react';
import { tap } from './telegram';
import type { Me, Section } from './types';
import { Heading, Sheet } from './ui';

const questions = [
  ['Как начать знакомство?', 'Открой «Знакомства». Поставь лайк или предложи дружбу. Чат откроется после взаимного лайка или принятия дружбы.'],
  ['Почему в ленте нет анкет?', 'Попробуй расширить возрастной диапазон и убрать часть фильтров. В ленте доступны только подходящие видимые анкеты.'],
  ['Кто видит мой Telegram?', 'Управляй обменом контактом в «Конфиденциальности». Запрос на обмен можно отправить из чата.'],
  ['Что происходит, если удалить диалог?', 'Диалог и его прежняя история исчезнут у тебя. У собеседника история сохранится. Если придёт новое сообщение, диалог снова появится.'],
  ['Как пожаловаться на пользователя?', 'В анкете, настройках диалога или меню сообщения нажми «Пожаловаться». Жалобу рассмотрит модератор Closer.'],
  ['Что делать, если Closer не открывается?', 'Проверь подключение и заново открой приложение через бота. Если ошибка повторяется, опиши её в разделе «Сообщить о баге или предложить идею».'],
];
const settings: { section: Section; title: string; hint: string; icon: LucideIcon }[] = [
  { section: 'theme', title: 'Оформление', hint: 'Светлая, тёмная или системная тема', icon: Moon },
  { section: 'notifications', title: 'Уведомления', hint: 'Какие события отправлять в Telegram', icon: Bell },
  { section: 'privacy', title: 'Конфиденциальность', hint: 'Видимость анкеты и обмен контактом', icon: ShieldCheck },
  { section: 'blocked', title: 'Заблокированные', hint: 'Управление блокировками', icon: EyeOff },
  { section: 'account', title: 'Аккаунт', hint: 'Управление данными', icon: Settings2 },
];

export default function More({ me, section }: { me: Me; section: (next: Section) => void }) {
  const [faq, setFaq] = useState(false);
  const [answer, setAnswer] = useState<number>();
  const reduced = useReducedMotion();
  const row = (Icon: LucideIcon, title: string, hint: string, action: () => void) =>
    <button key={title} type="button" className="more-row" onClick={() => { tap(); action(); }}>
      <span className="more-row-icon"><Icon size={20} /></span>
      <span><strong>{title}</strong><small>{hint}</small></span>
      <ChevronRight size={17} aria-hidden="true" />
    </button>;
  return <div className="section-page">
    <Heading title="Ещё" />
    <div className="more-columns">
      <section className="surface more-card">
        <h2>Настройки</h2>
        {settings.map(item => row(item.icon, item.title, item.hint, () => section(item.section)))}
      </section>
      <section className="surface more-card">
        <h2>Помощь</h2>
        {row(CircleHelp, 'Частые вопросы', 'Как пользоваться Closer', () => setFaq(true))}
        {row(MessageSquarePlus, 'Сообщить о баге или предложить идею', 'Можно приложить скриншот', () => section('feedback'))}
        {row(FileText, 'Правила и политика', 'Правила общения и обработка данных', () => section('legal'))}
        {(me.adminOwner || me.role) && <a className="more-row" href="/admin">
          <span className="more-row-icon"><ShieldCheck size={20} /></span><span><strong>Панель модерации</strong></span><ChevronRight size={17} />
        </a>}
      </section>
    </div>
    {faq && <Sheet title="Частые вопросы" close={() => setFaq(false)}>
      <div className="faq-list">
        {questions.map(([question, text], index) => <article key={question} className="faq-item">
          <button type="button" aria-expanded={answer === index} aria-controls={`closer-faq-${index}`}
            onClick={() => { tap(); setAnswer(answer === index ? undefined : index); }}>
            {question}<ChevronDown size={17} />
          </button>
          <div id={`closer-faq-${index}`}>
            <AnimatePresence initial={false}>{answer === index && <motion.div className="faq-answer"
              initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              transition={{ duration: reduced ? 0 : .22, ease: 'easeInOut' }}><p>{text}</p></motion.div>}</AnimatePresence>
          </div>
        </article>)}
      </div>
    </Sheet>}
  </div>;
}
