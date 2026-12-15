import { q } from '../db.js';

/**
 * Configuracion operativa de un producto. Si el producto aun no tiene fila
 * en producto_config se devuelven los valores por defecto de la tabla, asi
 * que ninguna pantalla depende de que alguien la haya guardado antes.
 */
export const CONFIG_POR_DEFECTO = Object.freeze({
  tiempo_gestion_seg: 180,
  alerta_seg: 60,
  max_fichas_abiertas: 1,
  max_cuotas_reprogramacion: 2,
  meta_gestiones: 150,
  meta_contactos: 30,
  meta_compromisos: 5,
  meta_monto_compromisos: 3000,
  meta_monto_pagos: 1500,
});

export async function leerConfigProducto(idproducto, ejecutor = { query: (s, p) => q(s, p).then((rows) => ({ rows })) }) {
  const { rows } = await ejecutor.query('SELECT * FROM producto_config WHERE idproducto = $1', [idproducto]);
  return { ...CONFIG_POR_DEFECTO, idproducto, ...(rows[0] ?? {}) };
}

/**
 * Comprueba un permiso fino del producto (producto_permiso) para el usuario
 * de la sesion: vale si su perfil o el propio usuario tienen la fila.
 * El Administrador siempre puede: es quien configura los permisos.
 */
export async function tienePermiso(client, idproducto, permiso, usuario) {
  if (usuario.rol === 'Administrador') return true;
  const { rowCount } = await client.query(
    `SELECT 1 FROM producto_permiso
     WHERE idproducto = $1 AND permiso = $2
       AND (tipousuario = $3 OR idusuario = $4)
     LIMIT 1`,
    [idproducto, permiso, usuario.rol, usuario.id]
  );
  return rowCount > 0;
}
