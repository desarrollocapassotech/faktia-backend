-- Recetas: materiales que lleva cada unidad de un ítem frecuente. Con el presupuesto aceptado, el listado
-- de materiales sale solo. Compatible con el código desplegado: solo agrega una tabla.

-- CreateTable
CREATE TABLE "recetas_materiales" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "itemBibliotecaId" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "cantidad" DECIMAL(15,3) NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "recetas_materiales_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "recetas_materiales_tenantId_itemBibliotecaId_materialId_key" ON "recetas_materiales"("tenantId", "itemBibliotecaId", "materialId");

-- AddForeignKey
ALTER TABLE "recetas_materiales" ADD CONSTRAINT "recetas_materiales_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recetas_materiales" ADD CONSTRAINT "recetas_materiales_tenantId_itemBibliotecaId_fkey" FOREIGN KEY ("tenantId", "itemBibliotecaId") REFERENCES "items_biblioteca"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recetas_materiales" ADD CONSTRAINT "recetas_materiales_tenantId_materialId_fkey" FOREIGN KEY ("tenantId", "materialId") REFERENCES "materiales"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
