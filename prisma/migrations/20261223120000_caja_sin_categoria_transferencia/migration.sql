-- Categorías de ingreso de la caja: se suma OTRO (lo que no es mostrador ni reparto) y se deja de usar
-- TRANSFERENCIA, que se superponía con el medio TRANSFERENCIA: lo que entró por transferencia es de
-- mostrador (el medio ya dice cómo entró).
-- Compatible con el código desplegado: el valor TRANSFERENCIA queda en el tipo (en desuso) y no se borra nada.
ALTER TYPE "CategoriaCaja" ADD VALUE IF NOT EXISTS 'OTRO';

UPDATE "movimientos_caja" SET "categoria" = 'MOSTRADOR' WHERE "categoria" = 'TRANSFERENCIA';
