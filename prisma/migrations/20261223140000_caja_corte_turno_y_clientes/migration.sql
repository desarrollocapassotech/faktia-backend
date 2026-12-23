-- Caja: hora de corte entre turnos por empresa, y los repartos con su cliente (a quién se le entregó).
-- Compatible con el código desplegado: solo agrega una tabla y una columna opcional.

-- CreateTable
CREATE TABLE "configuracion_caja" (
    "tenantId" TEXT NOT NULL,
    "inicioTurnoTarde" INTEGER NOT NULL DEFAULT 840,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "configuracion_caja_pkey" PRIMARY KEY ("tenantId")
);

-- AddForeignKey
ALTER TABLE "configuracion_caja" ADD CONSTRAINT "configuracion_caja_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "movimientos_caja" ADD COLUMN "clienteId" TEXT;

-- CreateIndex
CREATE INDEX "movimientos_caja_tenantId_clienteId_idx" ON "movimientos_caja"("tenantId", "clienteId");

-- AddForeignKey
ALTER TABLE "movimientos_caja" ADD CONSTRAINT "movimientos_caja_tenantId_clienteId_fkey" FOREIGN KEY ("tenantId", "clienteId") REFERENCES "clientes"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
