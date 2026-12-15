import { badRequest, noEncontrado } from './http.js';

/** Telefono de gestion: exactamente 9 digitos (movil peruano). */
export const TELEFONO_VALIDO = /^\d{9}$/;

export function validarTelefono(telefono, { obligatorio = true } = {}) {
  if (telefono === undefined || telefono === null || telefono === '') {
    if (obligatorio) throw badRequest('El telefono es obligatorio');
    return null;
  }
  const t = String(telefono).trim();
  if (!TELEFONO_VALIDO.test(t)) {
    throw badRequest('El telefono debe tener exactamente 9 digitos numericos');
  }
  return t;
}

/**
 * Foto de lo que el agente tenia en pantalla al gestionar: los cargues
 * diarios cambian deuda, mora e intereses, y el detalle de la gestion debe
 * mostrar sobre que datos se negocio, no los de hoy.
 */
export async function fotoCuenta(client, idcuenta) {
  const { rows } = await client.query(
    `SELECT jsonb_build_object(
       'capturado_en', NOW(),
       'cuenta', jsonb_build_object(
          'idcuenta', cg.idcuenta, 'cuenta', cg.cuenta, 'identificacion', cg.identificacion,
          'nombrecompleto', cg.nombrecompleto, 'producto', cg.producto_nombre,
          'subproducto', cg.subproducto, 'moneda', cg.moneda, 'deudatotal', cg.deudatotal,
          'interes', cg.interes, 'cancelaciondeuda', cg.cancelaciondeuda,
          'diasmora', cg.diasmora, 'fechacastigo', cg.fechacastigo,
          'fecha_ultimo_pago', cg.fecha_ultimo_pago, 'monto_ultimo_pago', cg.monto_ultimo_pago,
          'idcargue', cg.idcargue),
       'campanas', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
                   'porcentaje', c.porcentaje, 'montocampana', c.montocampana, 'detalle', c.detalle,
                   'fecha_inicio', c.campanadatofecha1, 'fecha_fin', c.campanadatofecha2))
          FROM campanas c
          JOIN cargues cr ON cr.idcargue = c.idcargue AND cr.estado = 'activo'
          WHERE c.identificacion = cg.identificacion AND c.cuenta = cg.cuenta AND c.estado = 'activo'
       ), '[]'::jsonb),
       'acuerdo_vigente', (
          SELECT jsonb_build_object(
                   'idacuerdo', a.idacuerdo, 'tipo', a.tipo, 'estado', a.estadoacuerdo,
                   'montonegociado', a.montonegociado, 'cantidadcuotas', a.cantidadcuotas)
          FROM acuerdo a WHERE a.idacuerdo = cg.idacuerdo_vigente)
     ) AS foto
     FROM cuenta_gestion cg WHERE cg.idcuenta = $1`,
    [idcuenta]
  );
  if (!rows[0]) throw noEncontrado('Cuenta no encontrada');
  return rows[0].foto;
}

/**
 * Registra en gestion una accion que no es un contacto (pago, reprogramacion,
 * cambio de estado). Usa la tipificacion del acuerdo; el trigger de rollups
 * la ignora por tipo_registro, asi que no infla los indicadores de contacto.
 */
export async function registrarAccionAcuerdo(client, { idacuerdo, tipoRegistro, observacion, idusuario, telefono }) {
  const { rows } = await client.query(
    `INSERT INTO gestion (
       fechagestion, idcuenta, idproducto, identificacion, cuenta,
       idtipificacion, idtipotipificacion, codtipotipificacion, idcanalcomunicacion, peso,
       telefono, observacion, destacado, idacuerdo, idusuario, tipo_registro, snapshot)
     SELECT NOW(), a.idcuenta, a.idproducto, a.identificacion, a.cuenta,
            t.idtipificacion, t.idtipotipificacion, tt.codtipotipificacion, t.idcanalcomunicacion, t.peso,
            COALESCE($3, a.telefono), $4, false, a.idacuerdo, $5, $2, NULL
     FROM acuerdo a
     JOIN tipificacion t ON t.idtipificacion = a.idtipificacion
     JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
     WHERE a.idacuerdo = $1
     RETURNING idgestion, fechagestion`,
    [idacuerdo, tipoRegistro, telefono ?? null, observacion, idusuario]
  );
  return rows[0];
}
