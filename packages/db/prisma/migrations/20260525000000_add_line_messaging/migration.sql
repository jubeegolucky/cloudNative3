ALTER TYPE "NotifChannel" ADD VALUE 'LINE';

ALTER TABLE "Employee" ADD COLUMN "lineUserId" TEXT;

CREATE UNIQUE INDEX "Employee_lineUserId_key" ON "Employee"("lineUserId");
