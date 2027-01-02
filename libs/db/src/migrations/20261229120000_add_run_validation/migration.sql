-- AlterTable
ALTER TABLE "PastRun" ADD COLUMN "validationID" BIGINT;

-- CreateTable
CREATE TABLE "RunValidation" (
    "id" BIGSERIAL NOT NULL,
    "userID" INTEGER NOT NULL,
    "mapID" INTEGER NOT NULL,
    "mapVersionID" UUID,
    "gamemode" SMALLINT NOT NULL,
    "trackType" SMALLINT NOT NULL,
    "trackNum" SMALLINT NOT NULL,
    "style" SMALLINT NOT NULL,
    "time" DOUBLE PRECISION NOT NULL,
    "status" SMALLINT NOT NULL DEFAULT 0,
    "code" TEXT,
    "reason" TEXT,
    "fileHash" CHAR(40) NOT NULL,
    "replayHash" CHAR(40) NOT NULL,
    "gameVersion" TEXT NOT NULL,
    "buildID" TEXT NOT NULL,
    "platform" SMALLINT NOT NULL,
    "tickCount" INTEGER NOT NULL,
    "attempts" SMALLINT NOT NULL DEFAULT 0,
    "claimedBy" TEXT,
    "claimedAt" TIMESTAMP(3),
    "validatedAt" TIMESTAMP(3),
    "validatorBuild" TEXT,
    "validatorPlatform" SMALLINT,
    "ticksSimulated" INTEGER,
    "playSeconds" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RunValidation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RunValidation_status_createdAt_idx" ON "RunValidation"("status", "createdAt");

-- CreateIndex
CREATE INDEX "RunValidation_userID_idx" ON "RunValidation"("userID");

-- CreateIndex
CREATE INDEX "RunValidation_mapID_idx" ON "RunValidation"("mapID");

-- CreateIndex
CREATE INDEX "PastRun_validationID_idx" ON "PastRun"("validationID");

-- AddForeignKey
ALTER TABLE "PastRun" ADD CONSTRAINT "PastRun_validationID_fkey" FOREIGN KEY ("validationID") REFERENCES "RunValidation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunValidation" ADD CONSTRAINT "RunValidation_userID_fkey" FOREIGN KEY ("userID") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunValidation" ADD CONSTRAINT "RunValidation_mapID_fkey" FOREIGN KEY ("mapID") REFERENCES "MMap"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunValidation" ADD CONSTRAINT "RunValidation_mapVersionID_fkey" FOREIGN KEY ("mapVersionID") REFERENCES "MapVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
