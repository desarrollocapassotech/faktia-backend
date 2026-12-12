-- Cobros registrados por un sistema integrado (API pública): su id externo, único por empresa.
-- Compatible con el código desplegado: solo agrega una columna opcional y su índice.

-- AlterTable
ALTER TABLE "recibos" ADD COLUMN "referenciaExterna" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "recibos_tenantId_referenciaExterna_key" ON "recibos"("tenantId", "referenciaExterna");
