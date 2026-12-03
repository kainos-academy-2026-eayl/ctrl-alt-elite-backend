-- AlterTable
ALTER TABLE "order" ADD COLUMN     "payment_method" VARCHAR(10) NOT NULL DEFAULT 'CREDIT',
ADD COLUMN     "stripe_checkout_session_id" VARCHAR(255);

-- CreateIndex
CREATE UNIQUE INDEX "order_stripe_checkout_session_id_key" ON "order"("stripe_checkout_session_id");
