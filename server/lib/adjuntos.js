import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { badRequest } from './http.js';

// Los adjuntos de acuerdos (correos o documentos de aprobacion) se guardan
// en disco, fuera del repositorio; en la base queda solo la ruta relativa.
export const DIR_ADJUNTOS = path.resolve(
  process.env.UPLOADS_DIR ||
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'uploads')
);

export const TIPOS_DOCUMENTO = ['Correo', 'Documento', 'Chat-WhatsApp'];
const MAX_BYTES = 5 * 1024 * 1024;
const MIME_PERMITIDOS = /^(application\/pdf|image\/(png|jpe?g|webp)|message\/rfc822|application\/vnd\.ms-outlook|text\/plain|application\/(msword|vnd\.openxmlformats-officedocument\.[a-z.]+))$/;

/**
 * Valida y guarda en disco los adjuntos recibidos en base64 dentro de una
 * transaccion ya abierta, y los registra en acuerdo_adjunto.
 *
 * adjuntos: [{ tipodocumento, nombrearchivo, tipomime, contenido (base64) }]
 */
export async function guardarAdjuntos(client, idacuerdo, adjuntos, idusuario) {
  if (!Array.isArray(adjuntos) || adjuntos.length === 0) return [];
  if (adjuntos.length > 5) throw badRequest('Se admiten como maximo 5 adjuntos por operacion');

  const guardados = [];
  for (const a of adjuntos) {
    if (!TIPOS_DOCUMENTO.includes(a.tipodocumento)) {
      throw badRequest(`Tipo de documento no valido: ${a.tipodocumento}`);
    }
    if (!a.nombrearchivo || !a.contenido) throw badRequest('Cada adjunto necesita nombre y contenido');
    if (a.tipomime && !MIME_PERMITIDOS.test(a.tipomime)) {
      throw badRequest(`Tipo de archivo no permitido: ${a.tipomime}`);
    }
    const datos = Buffer.from(String(a.contenido).replace(/^data:[^,]*,/, ''), 'base64');
    if (datos.length === 0) throw badRequest(`El archivo ${a.nombrearchivo} esta vacio`);
    if (datos.length > MAX_BYTES) throw badRequest(`El archivo ${a.nombrearchivo} supera 5 MB`);

    // Nombre en disco propio: nunca se usa el nombre que envia el cliente.
    const extension = path.extname(a.nombrearchivo).replace(/[^.\w]/g, '').slice(0, 10);
    const relativa = path.join('acuerdos', idacuerdo, `${randomUUID()}${extension}`);
    await mkdir(path.join(DIR_ADJUNTOS, 'acuerdos', idacuerdo), { recursive: true });
    await writeFile(path.join(DIR_ADJUNTOS, relativa), datos);

    const fila = await client.query(
      `INSERT INTO acuerdo_adjunto (idacuerdo, tipodocumento, nombrearchivo, tipomime, tamanobytes, ruta, idusuario)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING idadjunto, tipodocumento, nombrearchivo, tipomime, tamanobytes, fechacreacion`,
      [idacuerdo, a.tipodocumento, String(a.nombrearchivo).slice(0, 500), a.tipomime ?? null,
       datos.length, relativa, idusuario]
    );
    guardados.push(fila.rows[0]);
  }
  return guardados;
}
