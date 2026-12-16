-- Cuenta corriente de proveedores: compras (lo que se les debe) y pagos.
-- Compatible con el código desplegado: solo agrega un tipo y una tabla.

-- CreateEnum
CREATE TYPE "TipoMovimientoProveedor" AS ENUM ('COMPRA', 'PAGO');

-- CreateTable
CREATE TABLE "movimientos_proveedor" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "proveedorId" TEXT NOT NULL,
    "tipo" "TipoMovimientoProveedor" NOT NULL,
    "concepto" TEXT NOT NULL,
    "numero" TEXT,
    "moneda" "Moneda" NOT NULL,
    "importe" DECIMAL(15,2) NOT NULL,
    "fecha" DATE NOT NULL,
    "fechaVencimiento" DATE,
    "observaciones" TEXT,
    "creadoPorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "movimientos_proveedor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "movimientos_proveedor_tenantId_proveedorId_fecha_idx" ON "movimientos_proveedor"("tenantId", "proveedorId", "fecha");

-- CreateIndex
CREATE UNIQUE INDEX "movimientos_proveedor_tenantId_id_key" ON "movimientos_proveedor"("tenantId", "id");

-- AddForeignKey
ALTER TABLE "movimientos_proveedor" ADD CONSTRAINT "movimientos_proveedor_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimientos_proveedor" ADD CONSTRAINT "movimientos_proveedor_tenantId_proveedorId_fkey" FOREIGN KEY ("tenantId", "proveedorId") REFERENCES "proveedores"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
