import { z } from 'zod';
import { genders, goals, notificationTypes, reasons, termsVersion, traits } from '../../../config/catalog';
export const idSchema = z.uuid();
const text = (max: number) => z.string().trim().max(max);
const ids = (max = 18) => z.array(z.string().regex(/^[a-z0-9-]{2,45}$/)).max(max).transform(value => [...new Set(value)]);
const options = <T extends readonly [string, ...string[]]>(values: T) => z.array(z.enum(values)).max(values.length).transform(value => [...new Set(value)]);
export const preferencesSchema = z.object({
  minAge: z.number().int().min(18).max(120),
  maxAge: z.number().int().min(18).max(120),
  genders: options(genders), city: text(90), country: text(90), goals: options(goals),
  recent: z.boolean(), photosOnly: z.boolean(), friendsOnly: z.boolean(), interestIds: ids(),
}).refine(p => p.maxAge >= p.minAge, 'Проверьте возрастной диапазон');
export const profileSchema = z.object({
  firstName: text(48).min(1, 'Укажите имя'), lastName: text(60), birthDate: z.iso.date(), gender: z.enum(genders),
  city: text(90).min(1, 'Укажите город'), country: text(90),
  goals: options(goals).refine(g => g.length > 0, 'Выберите цель знакомства'),
  traits: options(traits), bio: text(1200), mood: text(40), format: text(50),
  interestIds: ids(), photoIds: z.array(idSchema).min(1, 'Загрузите хотя бы одну фотографию').max(6).transform(value => [...new Set(value)]),
  preferences: preferencesSchema.optional(), termsVersion: z.literal(termsVersion).optional(), confirmedAdult: z.literal(true).optional(),
});
export const settingsSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']), showActivity: z.boolean(), shareMatch: z.boolean(),
  shareFriend: z.boolean(), confirmContact: z.boolean(), notifications: options(notificationTypes),
}).partial();
export const messageSchema = z.object({
  text: text(4000), clientId: idSchema, replyToId: idSchema.optional(), assetId: idSchema.optional(),
}).refine(m => m.text.length > 0 || m.assetId, 'Введите сообщение или прикрепите фото');
export const reportSchema = z.object({ reason: z.enum(reasons), details: text(1500), messageIds: z.array(idSchema).max(3).default([]) });
