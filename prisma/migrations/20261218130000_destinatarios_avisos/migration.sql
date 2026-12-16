-- A qué correos se mandan los avisos de vencimientos. Vacío: a todos los usuarios de la empresa, como hasta ahora.
-- Compatible con el código desplegado: solo agrega una columna con valor por defecto.

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN "emailsAvisos" TEXT[] DEFAULT ARRAY[]::TEXT[];
