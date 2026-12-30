-- Obras más simples: ya no se cobra "por certificación de avance". Todo lo acordado se debe y vence
-- según la fecha de cada hito. La columna y la tabla de certificaciones quedan (sin uso) para no romper
-- el código desplegado.
UPDATE "movimientos_cuenta_corriente" SET "porCertificacion" = false WHERE "porCertificacion" = true;
