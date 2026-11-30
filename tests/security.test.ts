import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyInitData, ageInYears, pairOf, yearCutoff } from '../apps/api/src/security';
import { fixtureToken, signedInitData } from './fixtures';

const time = Date.UTC(2026, 10, 30, 12);
const telegramIdentity = { id: 43234234322, first_name: 'Алина', username: 'alina_test' };

test('Telegram проверяет подпись, дату и обязательный идентификатор', () => {
  const raw = signedInitData(telegramIdentity, time);
  assert.deepEqual(verifyInitData(raw, fixtureToken, time), telegramIdentity);
  assert.throws(() => verifyInitData(raw, 'wrong-token', time), /подпись/);
  const edited = new URLSearchParams(raw);
  edited.set('user', JSON.stringify({ ...telegramIdentity, id: 1 }));
  assert.throws(() => verifyInitData(edited.toString(), fixtureToken, time), /подпись/);
  assert.throws(() => verifyInitData(raw + '&auth_date=123', fixtureToken, time), /данные/);
  assert.throws(() => verifyInitData(raw, fixtureToken, time + 901000), /Срок/);
  assert.throws(() => verifyInitData(raw, fixtureToken, time - 31000), /Срок/);
  const invalid = signedInitData({ ...telegramIdentity, id: '123' }, time);
  assert.throws(() => verifyInitData(invalid, fixtureToken, time), /профиль/);
});

test('Возраст вычисляется по календарю UTC', () => {
  assert.equal(ageInYears(new Date('2008-11-30'), new Date(time)), 18);
  assert.equal(ageInYears(new Date('2008-12-01'), new Date(time)), 17);
  assert.equal(ageInYears(new Date('2008-02-29'), new Date('2026-02-28')), 17);
  assert.equal(ageInYears(new Date('2008-02-29'), new Date('2026-03-01')), 18);
  assert.equal(yearCutoff(18, new Date('2024-02-29')).toISOString().slice(0, 10), '2006-02-28');
});

test('Пары имеют одинаковый канонический ключ в обоих направлениях', () => {
  assert.deepEqual(pairOf('b', 'a'), { aId: 'a', bId: 'b' });
  assert.deepEqual(pairOf('a', 'b'), pairOf('b', 'a'));
});
