-- Panel de administración de Faktia: administradores de plataforma y registro de sus acciones.
-- Compatible con el código desplegado: solo agrega tablas.

-- CreateTable
CREATE TABLE "administradores_plataforma" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "nombre" TEXT,
    "passwordHash" TEXT NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "tokenVersion" INTEGER NOT NULL DEFAULT 0,
    "ultimoAcceso" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "administradores_plataforma_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acciones_admin" (
    "id" TEXT NOT NULL,
    "administradorId" TEXT NOT NULL,
    "tenantId" TEXT,
    "accion" TEXT NOT NULL,
    "detalle" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "acciones_admin_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "administradores_plataforma_email_key" ON "administradores_plataforma"("email");

-- CreateIndex
CREATE INDEX "acciones_admin_tenantId_createdAt_idx" ON "acciones_admin"("tenantId", "createdAt");

-- AddForeignKey
ALTER TABLE "acciones_admin" ADD CONSTRAINT "acciones_admin_administradorId_fkey" FOREIGN KEY ("administradorId") REFERENCES "administradores_plataforma"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

