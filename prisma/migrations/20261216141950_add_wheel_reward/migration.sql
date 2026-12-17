-- CreateEnum
CREATE TYPE "WheelPrize" AS ENUM ('PERCENT_10', 'PERCENT_15', 'PERCENT_20', 'PERCENT_25', 'PERCENT_30', 'FREE_DELIVERY');

-- CreateTable
CREATE TABLE "WheelReward" (
    "customerId" TEXT NOT NULL,
    "prize" "WheelPrize" NOT NULL,
    "code" VARCHAR(255) NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "orderId" TEXT,
    "redeemedAt" TIMESTAMP(3),

    CONSTRAINT "WheelReward_pkey" PRIMARY KEY ("customerId")
);

-- CreateIndex
CREATE UNIQUE INDEX "WheelReward_code_key" ON "WheelReward"("code");

-- CreateIndex
CREATE UNIQUE INDEX "WheelReward_orderId_key" ON "WheelReward"("orderId");

-- AddForeignKey
ALTER TABLE "WheelReward" ADD CONSTRAINT "WheelReward_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WheelReward" ADD CONSTRAINT "WheelReward_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
