CREATE TABLE "StaffEntraIdentity" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tenantId" UUID NOT NULL,
    "objectId" UUID NOT NULL,
    CONSTRAINT "StaffEntraIdentity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StaffEntraIdentity_userId_key" ON "StaffEntraIdentity"("userId");
CREATE UNIQUE INDEX "StaffEntraIdentity_tenantId_objectId_key" ON "StaffEntraIdentity"("tenantId", "objectId");
ALTER TABLE "StaffEntraIdentity" ADD CONSTRAINT "StaffEntraIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "EntraUsedToken" (
    "tokenHash" VARCHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EntraUsedToken_pkey" PRIMARY KEY ("tokenHash")
);

CREATE INDEX "EntraUsedToken_expiresAt_idx" ON "EntraUsedToken"("expiresAt");

CREATE TABLE "StaffEntraLinkAudit" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tenantId" UUID NOT NULL,
    "objectId" UUID NOT NULL,
    "action" VARCHAR(16) NOT NULL,
    "reference" VARCHAR(200) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffEntraLinkAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StaffEntraLinkAudit_userId_createdAt_idx" ON "StaffEntraLinkAudit"("userId", "createdAt");
