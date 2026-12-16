-- Importe unitario en los ítems de presupuestos y en la biblioteca (con su moneda).
-- Compatible con el código desplegado: solo agrega columnas opcionales o con valor por defecto.

-- AlterTable
ALTER TABLE "presupuesto_items" ADD COLUMN "importeUnitario" DECIMAL(15,2);

-- AlterTable
ALTER TABLE "items_biblioteca" ADD COLUMN "importeUnitario" DECIMAL(15,2),
ADD COLUMN "moneda" "Moneda" NOT NULL DEFAULT 'ARS';
