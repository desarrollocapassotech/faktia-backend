import { esDireccionPrivada, mimeImagenWeb, traerImagen } from './traer-imagen';

describe('traerImagen', () => {
  it('reconoce las direcciones privadas', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.10', '172.20.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', '::ffff:127.0.0.1', '0.0.0.0']) expect(esDireccionPrivada(ip)).toBe(true);
    for (const ip of ['8.8.8.8', '200.45.10.1', '2800:3f0:4001::200e']) expect(esDireccionPrivada(ip)).toBe(false);
  });

  it('reconoce las imágenes por su firma', () => {
    expect(mimeImagenWeb(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(mimeImagenWeb(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(mimeImagenWeb(Buffer.from('RIFF0000WEBPVP8 '))).toBe('image/webp');
    expect(mimeImagenWeb(Buffer.from('<html></html>'))).toBeNull();
  });

  it('rechaza direcciones que no son http ni de internet', async () => {
    await expect(traerImagen('ftp://ejemplo.com/a.png')).rejects.toThrow('http');
    await expect(traerImagen('http://127.0.0.1/a.png')).rejects.toThrow('internet');
    await expect(traerImagen('http://[::1]/a.png')).rejects.toThrow('internet');
    await expect(traerImagen('no es una dirección')).rejects.toThrow('válida');
  });
});
