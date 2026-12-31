-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "IdentityStatus" AS ENUM ('active', 'inactive', 'terminated');

-- CreateEnum
CREATE TYPE "ApplicationType" AS ENUM ('source', 'target', 'both');

-- CreateEnum
CREATE TYPE "ProvisioningMode" AS ENUM ('internal', 'external');

-- CreateEnum
CREATE TYPE "LeaverAction" AS ENUM ('disable', 'delete');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('enabled', 'disabled');

-- CreateEnum
CREATE TYPE "Sensitivity" AS ENUM ('low', 'medium', 'high', 'critical');

-- CreateEnum
CREATE TYPE "LifecycleEventType" AS ENUM ('joiner', 'mover', 'leaver', 'rehire');

-- CreateEnum
CREATE TYPE "EventStatus" AS ENUM ('success', 'partial', 'failed');

-- CreateEnum
CREATE TYPE "StepResult" AS ENUM ('success', 'failure', 'skipped');

-- CreateEnum
CREATE TYPE "ChangeSource" AS ENUM ('rest', 'scim', 'ui', 'lifecycle', 'system');

-- CreateTable
CREATE TABLE "identities" (
    "id" UUID NOT NULL,
    "employeeId" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "displayName" TEXT,
    "email" TEXT NOT NULL,
    "department" TEXT,
    "title" TEXT,
    "location" TEXT,
    "managerId" UUID,
    "status" "IdentityStatus" NOT NULL DEFAULT 'active',
    "hireDate" DATE,
    "terminationDate" DATE,
    "attributes" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "applications" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" "ApplicationType" NOT NULL DEFAULT 'target',
    "provisioningMode" "ProvisioningMode" NOT NULL DEFAULT 'internal',
    "leaverAction" "LeaverAction" NOT NULL DEFAULT 'disable',
    "accountSchema" JSONB NOT NULL DEFAULT '[]',
    "entitlementSchema" JSONB NOT NULL DEFAULT '[]',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "identityId" UUID,
    "nativeId" TEXT NOT NULL,
    "displayName" TEXT,
    "status" "AccountStatus" NOT NULL DEFAULT 'enabled',
    "passwordHash" TEXT,
    "attributes" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entitlements" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'group',
    "value" TEXT NOT NULL,
    "displayName" TEXT,
    "description" TEXT,
    "privileged" BOOLEAN NOT NULL DEFAULT false,
    "sensitivity" "Sensitivity" NOT NULL DEFAULT 'low',
    "attributes" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_entitlements" (
    "accountId" UUID NOT NULL,
    "entitlementId" UUID NOT NULL,
    "birthright" BOOLEAN NOT NULL DEFAULT false,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_entitlements_pkey" PRIMARY KEY ("accountId","entitlementId")
);

-- CreateTable
CREATE TABLE "birthright_rules" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "criteria" JSONB NOT NULL DEFAULT '{}',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "birthright_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lifecycle_events" (
    "id" UUID NOT NULL,
    "type" "LifecycleEventType" NOT NULL,
    "identityId" UUID,
    "status" "EventStatus" NOT NULL,
    "dryRun" BOOLEAN NOT NULL DEFAULT false,
    "actor" TEXT,
    "input" JSONB NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "lifecycle_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lifecycle_steps" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "applicationId" UUID,
    "accountId" UUID,
    "entitlementId" UUID,
    "result" "StepResult" NOT NULL,
    "message" TEXT,
    "detail" JSONB,

    CONSTRAINT "lifecycle_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor" TEXT NOT NULL,
    "source" "ChangeSource" NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "before" JSONB,
    "after" JSONB,
    "success" BOOLEAN NOT NULL,
    "message" TEXT,
    "requestId" TEXT,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_BirthrightRuleToEntitlement" (
    "A" UUID NOT NULL,
    "B" UUID NOT NULL,

    CONSTRAINT "_BirthrightRuleToEntitlement_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "identities_employeeId_key" ON "identities"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "identities_email_key" ON "identities"("email");

-- CreateIndex
CREATE INDEX "identities_status_idx" ON "identities"("status");

-- CreateIndex
CREATE INDEX "identities_department_idx" ON "identities"("department");

-- CreateIndex
CREATE INDEX "identities_managerId_idx" ON "identities"("managerId");

-- CreateIndex
CREATE UNIQUE INDEX "applications_key_key" ON "applications"("key");

-- CreateIndex
CREATE INDEX "accounts_identityId_idx" ON "accounts"("identityId");

-- CreateIndex
CREATE INDEX "accounts_status_idx" ON "accounts"("status");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_applicationId_nativeId_key" ON "accounts"("applicationId", "nativeId");

-- CreateIndex
CREATE INDEX "entitlements_privileged_idx" ON "entitlements"("privileged");

-- CreateIndex
CREATE UNIQUE INDEX "entitlements_applicationId_type_value_key" ON "entitlements"("applicationId", "type", "value");

-- CreateIndex
CREATE INDEX "account_entitlements_entitlementId_idx" ON "account_entitlements"("entitlementId");

-- CreateIndex
CREATE INDEX "birthright_rules_applicationId_idx" ON "birthright_rules"("applicationId");

-- CreateIndex
CREATE INDEX "lifecycle_events_identityId_idx" ON "lifecycle_events"("identityId");

-- CreateIndex
CREATE INDEX "lifecycle_events_createdAt_idx" ON "lifecycle_events"("createdAt");

-- CreateIndex
CREATE INDEX "lifecycle_steps_eventId_idx" ON "lifecycle_steps"("eventId");

-- CreateIndex
CREATE INDEX "audit_log_targetType_targetId_idx" ON "audit_log"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "audit_log_at_idx" ON "audit_log"("at");

-- CreateIndex
CREATE INDEX "_BirthrightRuleToEntitlement_B_index" ON "_BirthrightRuleToEntitlement"("B");

-- AddForeignKey
ALTER TABLE "identities" ADD CONSTRAINT "identities_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "identities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_identityId_fkey" FOREIGN KEY ("identityId") REFERENCES "identities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entitlements" ADD CONSTRAINT "entitlements_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_entitlements" ADD CONSTRAINT "account_entitlements_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_entitlements" ADD CONSTRAINT "account_entitlements_entitlementId_fkey" FOREIGN KEY ("entitlementId") REFERENCES "entitlements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "birthright_rules" ADD CONSTRAINT "birthright_rules_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lifecycle_events" ADD CONSTRAINT "lifecycle_events_identityId_fkey" FOREIGN KEY ("identityId") REFERENCES "identities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lifecycle_steps" ADD CONSTRAINT "lifecycle_steps_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "lifecycle_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_BirthrightRuleToEntitlement" ADD CONSTRAINT "_BirthrightRuleToEntitlement_A_fkey" FOREIGN KEY ("A") REFERENCES "birthright_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_BirthrightRuleToEntitlement" ADD CONSTRAINT "_BirthrightRuleToEntitlement_B_fkey" FOREIGN KEY ("B") REFERENCES "entitlements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

