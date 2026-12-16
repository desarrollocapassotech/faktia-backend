-- Lo que preguntan las empresas al asistente, para verlo desde el panel de Faktia.
-- Compatible con el código desplegado: solo agrega una tabla.

-- CreateTable
CREATE TABLE "consultas_asistente" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "usuarioId" TEXT,
    "pregunta" TEXT NOT NULL,
    "respuesta" TEXT NOT NULL,
    "herramienta" TEXT,
    "tema" TEXT,
    "error" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consultas_asistente_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "consultas_asistente_tenantId_createdAt_idx" ON "consultas_asistente"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "consultas_asistente_createdAt_idx" ON "consultas_asistente"("createdAt");

-- AddForeignKey
ALTER TABLE "consultas_asistente" ADD CONSTRAINT "consultas_asistente_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
