-- AlterTable
ALTER TABLE "User" ADD COLUMN "preferredCurrency" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN "autoConvertCurrency" BOOLEAN NOT NULL DEFAULT false;
