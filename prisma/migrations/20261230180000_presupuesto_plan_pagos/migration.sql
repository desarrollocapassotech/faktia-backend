-- Forma de pago del presupuesto en porcentajes: sale en el PDF y la obra nace con esos pagos.
ALTER TABLE "presupuestos" ADD COLUMN "planPagos" JSONB NOT NULL DEFAULT '[]';
