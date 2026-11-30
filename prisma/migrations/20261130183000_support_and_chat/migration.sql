-- AlterTable
ALTER TABLE "ConversationMember" ADD COLUMN     "clearedAt" TIMESTAMPTZ,
ADD COLUMN     "hidden" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SupportTicket" ADD COLUMN     "assetId" TEXT,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'QUESTION';

-- CreateTable
CREATE TABLE "SupportMail" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT,
    "reportId" TEXT,
    "nextAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SupportMail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupportMail_ticketId_key" ON "SupportMail"("ticketId");

-- CreateIndex
CREATE UNIQUE INDEX "SupportMail_reportId_key" ON "SupportMail"("reportId");

-- CreateIndex
CREATE INDEX "SupportMail_sentAt_nextAt_idx" ON "SupportMail"("sentAt", "nextAt");

-- CreateIndex
CREATE UNIQUE INDEX "SupportTicket_assetId_key" ON "SupportTicket"("assetId");

-- AddForeignKey
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportMail" ADD CONSTRAINT "SupportMail_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportMail" ADD CONSTRAINT "SupportMail_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SupportMail" ADD CONSTRAINT "SupportMail_one_source" CHECK (num_nonnulls("ticketId", "reportId") = 1);
