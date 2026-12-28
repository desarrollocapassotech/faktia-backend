import { PNG } from 'pngjs';
import { generarPdfListado, type ListadoParaPdf } from './pdf-listado';

const png = () => {
  const p = new PNG({ width: 8, height: 8 });
  p.data.fill(128);
  return PNG.sync.write(p);
};

const listado = (foto: Buffer | null): ListadoParaPdf => ({
  titulo: 'Portón',
  fecha: '2026-12-28',
  proyecto: null,
  presupuesto: null,
  cliente: { razonSocial: 'Diego Streck' },
  proveedor: null,
  destino: null,
  observaciones: null,
  precios: 'VENTA',
  renglones: [{ cantidad: '2', nombre: 'Chapa', unidad: 'chapas', precioCosto: null, monedaCosto: null, precioVenta: '1000', monedaVenta: 'ARS', subtotal: '2000', foto }],
  totales: [{ moneda: 'ARS', total: '2000' }],
});

const empresa = { nombre: 'Herrería', domicilio: 'General Ramírez', telefono: '343 400-0000', email: null, cuit: '20111111112' };

describe('generarPdfListado', () => {
  it('arma el PDF con la foto del material', async () => {
    const pdf = await generarPdfListado(listado(png()), empresa, {}, 'Obra');
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('una foto ilegible no rompe el PDF', async () => {
    const pdf = await generarPdfListado(listado(Buffer.from('no es una imagen')), empresa, {}, 'Obra');
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  });
});
