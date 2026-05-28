-- CreateTable
CREATE TABLE "WorkArea" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "defaultLang" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkArea_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Employee"
ADD COLUMN "nationality" TEXT NOT NULL DEFAULT 'tw',
ADD COLUMN "workAreaId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "WorkArea_code_key" ON "WorkArea"("code");

-- CreateIndex
CREATE INDEX "WorkArea_countryCode_idx" ON "WorkArea"("countryCode");

-- CreateIndex
CREATE INDEX "Employee_workAreaId_idx" ON "Employee"("workAreaId");

-- CreateIndex
CREATE INDEX "Employee_nationality_idx" ON "Employee"("nationality");

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_workAreaId_fkey" FOREIGN KEY ("workAreaId") REFERENCES "WorkArea"("id") ON DELETE SET NULL ON UPDATE CASCADE;
