-- Caja por turno (ingresos y egresos con cheques) y perfil de usuario (administrador o empleado).
-- Compatible con el código desplegado: solo agrega tipos, una columna con default y dos tablas.

-- CreateEnum
CREATE TYPE "PerfilUsuario" AS ENUM ('ADMINISTRADOR', 'EMPLEADO');

-- CreateEnum
CREATE TYPE "TurnoCaja" AS ENUM ('MANANA', 'TARDE');

-- CreateEnum
CREATE TYPE "TipoMovimientoCaja" AS ENUM ('INGRESO', 'EGRESO');

-- CreateEnum
CREATE TYPE "CategoriaCaja" AS ENUM ('MOSTRADOR', 'TRANSFERENCIA', 'REPARTO', 'GASTO', 'PAGO_PROVEEDOR');

-- CreateEnum
CREATE TYPE "MedioPagoCaja" AS ENUM ('EFECTIVO', 'TRANSFERENCIA', 'CHEQUE', 'OTRO');

-- CreateEnum
CREATE TYPE "TipoCheque" AS ENUM ('PROPIO', 'TERCERO');

-- CreateEnum
CREATE TYPE "EstadoCheque" AS ENUM ('EN_CARTERA', 'ENTREGADO', 'DEPOSITADO', 'RECHAZADO', 'ANULADO');

-- AlterTable
ALTER TABLE "usuarios" ADD COLUMN     "perfil" "PerfilUsuario" NOT NULL DEFAULT 'ADMINISTRADOR';

-- CreateTable
CREATE TABLE "movimientos_caja" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "tipo" "TipoMovimientoCaja" NOT NULL,
    "fecha" DATE NOT NULL,
    "turno" "TurnoCaja" NOT NULL,
    "categoria" "CategoriaCaja" NOT NULL,
    "medio" "MedioPagoCaja" NOT NULL,
    "importe" DECIMAL(15,2) NOT NULL,
    "concepto" TEXT,
    "proveedorId" TEXT,
    "chequeId" TEXT,
    "observaciones" TEXT,
    "creadoPorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "movimientos_caja_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cheques" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "tipo" "TipoCheque" NOT NULL,
    "estado" "EstadoCheque" NOT NULL,
    "banco" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "librador" TEXT,
    "cuitLibrador" TEXT,
    "fechaEmision" DATE,
    "fechaPago" DATE NOT NULL,
    "importe" DECIMAL(15,2) NOT NULL,
    "proveedorId" TEXT,
    "observaciones" TEXT,
    "creadoPorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cheques_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "movimientos_caja_tenantId_fecha_idx" ON "movimientos_caja"("tenantId", "fecha");

-- CreateIndex
CREATE INDEX "movimientos_caja_tenantId_chequeId_idx" ON "movimientos_caja"("tenantId", "chequeId");

-- CreateIndex
CREATE UNIQUE INDEX "movimientos_caja_tenantId_id_key" ON "movimientos_caja"("tenantId", "id");

-- CreateIndex
CREATE INDEX "cheques_tenantId_estado_fechaPago_idx" ON "cheques"("tenantId", "estado", "fechaPago");

-- CreateIndex
CREATE UNIQUE INDEX "cheques_tenantId_id_key" ON "cheques"("tenantId", "id");

-- AddForeignKey
ALTER TABLE "movimientos_caja" ADD CONSTRAINT "movimientos_caja_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimientos_caja" ADD CONSTRAINT "movimientos_caja_tenantId_proveedorId_fkey" FOREIGN KEY ("tenantId", "proveedorId") REFERENCES "proveedores"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimientos_caja" ADD CONSTRAINT "movimientos_caja_tenantId_chequeId_fkey" FOREIGN KEY ("tenantId", "chequeId") REFERENCES "cheques"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_tenantId_proveedorId_fkey" FOREIGN KEY ("tenantId", "proveedorId") REFERENCES "proveedores"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

