-- Cliente en los listados de materiales (para quién es el cálculo).
-- Compatible con el código desplegado: solo agrega una columna opcional.

-- AlterTable
ALTER TABLE "listados_materiales" ADD COLUMN "clienteId" TEXT;

-- AddForeignKey
ALTER TABLE "listados_materiales" ADD CONSTRAINT "listados_materiales_tenantId_clienteId_fkey" FOREIGN KEY ("tenantId", "clienteId") REFERENCES "clientes"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
