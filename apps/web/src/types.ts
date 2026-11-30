export type Theme = 'light' | 'dark' | 'system';
export type Photo = { id: string; url: string; thumbnail: string; status?: string };
export type Tag = { id: string; label: string; emoji: string; common?: boolean };
export type Card = {
  id: string; test: boolean; firstName: string; lastName: string; age: number; city: string; country: string; gender: string;
  goals: string[]; traits: string[]; bio: string; mood: string; format: string; available: boolean; recentlyActive: boolean;
  interests: Tag[]; photos: Photo[];
};
export type Preferences = {
  minAge: number; maxAge: number; genders: string[]; city: string; country: string;
  goals: string[]; recent: boolean; photosOnly: boolean; friendsOnly: boolean; interestIds: string[];
};
export type Settings = {
  theme: Theme; showActivity: boolean; shareMatch: boolean; shareFriend: boolean;
  confirmContact: boolean; notifications: string[];
};
export type Me = {
  id: string; test: boolean; firstName: string; lastName: string; username: string | null; locale: string;
  telegramPhoto: string | null; canMessage: boolean; role: 'ADMIN' | 'MODERATOR' | null; adminOwner: boolean;
  settings: Settings | null; preferences: Preferences; matches: number; friends: number; incoming: number;
  profile: (Card & { birthDate: string; hidden: boolean; paused: boolean; completion: number; moderation: string }) | null;
};
export type Summary = { unread: number; incoming: number; likes: number };
export type DevUser = 'sasha' | 'alina' | 'new' | 'moderator';
export type Tab = 'discover' | 'friends' | 'likes' | 'chats' | 'profile' | 'more';
export type Section = 'support' | 'feedback' | 'notifications' | 'privacy' | 'theme' | 'blocked' | 'account' | 'legal';
export type Page<T> = { items: T[]; next: number | null };
export type Relation = { id: string; profile: Card; status?: string; greeting?: string; createdAt: string };
export type Conversation = { id: string; peer: Card; pinned: boolean; muted: boolean; unread: number; last?: {text:string; createdAt:string; mine:boolean}; updatedAt: string; matched:boolean; friendly:boolean };
export type Message = {
  id: string; conversationId: string; senderId: string; clientId: string; text: string;
  createdAt: string; editedAt?: string | null; deletedAt?: string | null;
  replyTo?: { id: string; text: string } | null; attachments: { id: string; url: string }[];
  pending?: 'sending' | 'failed';
};
export type Receipt = { conversationId?: string; readAt?: string | null; deliveredAt?: string | null };
export type History = { items: Message[]; next: string | null; peer: Card; receipt: Receipt; clearedAt: string | null };
export type Contact = { username: string | null; outgoing: boolean; incoming: boolean; shared: boolean };

export type Ticket = { id: string; kind: 'QUESTION' | 'BUG' | 'IDEA'; text: string; reply: string | null; assetId: string | null; createdAt: string };
