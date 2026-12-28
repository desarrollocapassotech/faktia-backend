-- Fotos ilustrativas de los materiales (salen en el PDF del listado) y tilde por listado para mostrarlas.
-- Compatible con el código desplegado: solo agrega una columna con default y una tabla.

-- AlterTable
ALTER TABLE "listados_materiales" ADD COLUMN     "fotosEnPdf" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "fotos_materiales" (
    "tenantId" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "imagen" BYTEA NOT NULL,
    "mime" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fotos_materiales_pkey" PRIMARY KEY ("tenantId","materialId")
);

-- AddForeignKey
ALTER TABLE "fotos_materiales" ADD CONSTRAINT "fotos_materiales_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos_materiales" ADD CONSTRAINT "fotos_materiales_tenantId_materialId_fkey" FOREIGN KEY ("tenantId", "materialId") REFERENCES "materiales"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

