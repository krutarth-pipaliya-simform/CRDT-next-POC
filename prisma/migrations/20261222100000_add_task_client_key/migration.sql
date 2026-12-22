-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "clientKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Task_clientKey_key" ON "Task"("clientKey");
