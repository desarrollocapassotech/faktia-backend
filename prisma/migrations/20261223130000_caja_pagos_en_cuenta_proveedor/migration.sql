-- Un pago a proveedor cargado en la caja queda también como pago en la cuenta corriente del proveedor.
ALTER TABLE "movimientos_proveedor" ADD COLUMN "movimientoCajaId" TEXT;
CREATE UNIQUE INDEX "movimientos_proveedor_movimientoCajaId_key" ON "movimientos_proveedor"("movimientoCajaId");
ALTER TABLE "movimientos_proveedor" ADD CONSTRAINT "movimientos_proveedor_movimientoCajaId_fkey" FOREIGN KEY ("movimientoCajaId") REFERENCES "movimientos_caja"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Los pagos que ya estaban en la caja pasan a la cuenta corriente.
INSERT INTO "movimientos_proveedor" ("id", "tenantId", "proveedorId", "tipo", "concepto", "moneda", "importe", "fecha", "creadoPorId", "createdAt", "updatedAt", "movimientoCajaId")
SELECT 'caja_' || mc."id", mc."tenantId", mc."proveedorId", 'PAGO', COALESCE(NULLIF(TRIM(mc."concepto"), ''), 'Pago desde la caja'), 'ARS', mc."importe", mc."fecha", mc."creadoPorId", mc."createdAt", NOW(), mc."id"
FROM "movimientos_caja" mc
WHERE mc."categoria" = 'PAGO_PROVEEDOR' AND mc."proveedorId" IS NOT NULL;
