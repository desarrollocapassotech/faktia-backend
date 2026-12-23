-- Qué modelo contestó cada consulta del asistente y cuánto costó: con esto se controla el tope de
-- gasto del mes (y, más adelante, lo que consume cada empresa con un plan pago). Solo agrega columnas.
ALTER TABLE "consultas_asistente"
  ADD COLUMN "proveedor" TEXT,
  ADD COLUMN "modelo" TEXT,
  ADD COLUMN "tokensEntrada" INTEGER,
  ADD COLUMN "tokensSalida" INTEGER,
  ADD COLUMN "costoUsd" DECIMAL(12,6);

CREATE INDEX "consultas_asistente_proveedor_createdAt_idx" ON "consultas_asistente"("proveedor", "createdAt");
