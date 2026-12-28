-- Clave de AfipSDK por empresa: cada cliente usa su propia cuenta (el plan gratis admite un solo CUIT).
-- Solo agrega columnas nulables: el código desplegado sigue andando con la clave del servidor.
ALTER TABLE "tenants"
  ADD COLUMN "afipSdkClaveCifrada" TEXT,
  ADD COLUMN "afipSdkClaveFinal" TEXT,
  ADD COLUMN "afipSdkClaveCargadaEn" TIMESTAMP(3);
