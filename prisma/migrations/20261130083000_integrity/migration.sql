ALTER TABLE "User" ADD COLUMN "isTest" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD CONSTRAINT "User_telegram_identity_check" CHECK (
  ("isTest" AND "telegramId" < 0) OR (NOT "isTest" AND "telegramId" > 0)
);
ALTER TABLE "Match" ADD CONSTRAINT "Match_pair_order" CHECK ("aId" < "bId");
ALTER TABLE "Friendship" ADD CONSTRAINT "Friendship_pair_order" CHECK ("aId" < "bId");
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_pair_order" CHECK ("aId" < "bId");
ALTER TABLE "Like" ADD CONSTRAINT "Like_not_self" CHECK ("fromId" <> "toId");
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_not_self" CHECK ("fromId" <> "toId");
ALTER TABLE "FriendRequest" ADD CONSTRAINT "FriendRequest_not_self" CHECK ("fromId" <> "toId");
ALTER TABLE "Block" ADD CONSTRAINT "Block_not_self" CHECK ("fromId" <> "toId");
ALTER TABLE "Photo" ADD CONSTRAINT "Photo_position_check" CHECK (position >= 0 AND position < 6);
ALTER TABLE "SearchPreferences" ADD CONSTRAINT "SearchPreferences_age_check" CHECK ("minAge" >= 18 AND "maxAge" >= "minAge" AND "maxAge" <= 120);
