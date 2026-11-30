import { readFile } from 'node:fs/promises';
import { db, localAuth, redis } from '../apps/api/src/db';
import { initCatalog } from '../apps/api/src/profiles';
import { prepareStorage, storeImage } from '../apps/api/src/media';

const people = [
  { telegramId: -910001n, firstName: 'Саша', handle: 'sasha', age: 27, gender: 'Мужчина', photo: 'sasha', bio: 'Люблю городские прогулки, плёночные снимки и долгие разговоры за кофе.', tags: ['music','movies','photo','walks','books','cooking','travel','art'] },
  { telegramId: -910002n, firstName: 'Алина', handle: 'alina', age: 25, gender: 'Женщина', photo: 'alina-2', bio: 'Люблю плёночную фотографию, долгие прогулки и кофе в маленьких кофейнях. Буду рада знакомству ✨', tags: ['photo','walks','art','music','cooking'] },
  { telegramId: -910003n, firstName: 'Лена', handle: 'lena', age: 24, gender: 'Женщина', photo: 'lena', bio: 'Ищу компанию на камерные концерты и прогулки по городу.', tags: ['music','movies','walks'] },
  { telegramId: -910004n, firstName: 'Никита', handle: 'nikita', age: 28, gender: 'Мужчина', photo: 'nikita', bio: 'Снимаю портреты, читаю и собираю друзей на настольные игры.', tags: ['books','tabletop','photo'] },
  { telegramId: -910005n, firstName: 'Маша', handle: 'masha', age: 26, gender: 'Женщина', photo: 'masha', bio: 'В свободное время рисую. Умею готовить отличный завтрак.', tags: ['art','cooking','animals'] },
  { telegramId: -910006n, firstName: 'Дана', handle: 'dana', age: 23, gender: 'Женщина', photo: 'alina', bio: 'Смотрю старое кино и люблю собирать плейлисты для друзей.', tags: ['movies','music'] },
];

async function seed() {
  if (!localAuth) throw new Error('Seed требует локального DEV_AUTH=true');
  await initCatalog();
  await prepareStorage();
  for (const p of people) {
    const user = await db.user.upsert({
      where: { telegramId: p.telegramId },
      create: { telegramId: p.telegramId, isTest: true, firstName: p.firstName, telegramUsername: `closer_test_${p.handle}`, settings: { create: { notifications: [], showActivity: true } } },
      update: {},
    });
    const profile = await db.profile.findUnique({ where: { userId: user.id } });
    if (profile) continue;
    const now = new Date();
    const birthDate = new Date(Date.UTC(now.getUTCFullYear() - p.age, 0, 10));
    const asset = await storeImage(user.id, 'PROFILE', await readFile(`dev/photos/${p.photo}.jpg`), 'image/jpeg');
    await db.profile.create({
      data: {
        userId: user.id, firstName: p.firstName, lastName: '', birthDate, city: 'Санкт-Петербург', country: 'Россия',
        gender: p.gender, goals: p.handle === 'alina' ? ['Общение', 'Дружба', 'Совместные прогулки'] : ['Дружба', 'Совместные прогулки'], traits: ['Интроверт'], bio: p.bio, termsVersion: '2026-11-30',
        photos: { create: { assetId: asset.id, position: 0 } },
      },
    });
    await db.userInterest.createMany({ data: p.tags.map(interestId => ({ userId: user.id, interestId })) });
  }
}
void seed().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { await db.$disconnect(); redis.disconnect(); });
