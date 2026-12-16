-- Búsquedas en el padrón de ARCA por empresa y mes, para el límite mensual.
-- Compatible con el código desplegado: solo agrega una tabla.

-- CreateTable
CREATE TABLE "consumos_padron" (
    "tenantId" TEXT NOT NULL,
    "mes" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "consumos_padron_pkey" PRIMARY KEY ("tenantId", "mes")
);

-- CreateIndex
CREATE INDEX "consumos_padron_mes_idx" ON "consumos_padron"("mes");

-- AddForeignKey
ALTER TABLE "consumos_padron" ADD CONSTRAINT "consumos_padron_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
