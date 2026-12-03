// Formatos de presentacion compartidos por las pantallas de cobranza.
// El API devuelve montos como texto (NUMERIC) y fechas DATE como 'YYYY-MM-DD'.

/** Monto en la moneda de la cuenta (PEN por defecto), formato peruano. */
export function formatearMoneda(valor: number | string | null | undefined, moneda?: string | null) {
  const n = Number(valor ?? 0);
  const codigo = (moneda || 'PEN').toUpperCase();
  try {
    return new Intl.NumberFormat('es-PE', {
      style: 'currency',
      currency: codigo,
      minimumFractionDigits: 2,
    }).format(Number.isFinite(n) ? n : 0);
  } catch {
    return `${codigo} ${(Number.isFinite(n) ? n : 0).toFixed(2)}`;
  }
}

/** Fecha local en 'YYYY-MM-DD' (sin el corrimiento de toISOString a UTC). */
export function fechaLocal(fecha: Date = new Date()) {
  const y = fecha.getFullYear();
  const m = String(fecha.getMonth() + 1).padStart(2, '0');
  const d = String(fecha.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 'YYYY-MM-DD' (o ISO) -> 'DD/MM/YYYY'. Vacio si no hay fecha. */
export function formatearFecha(fecha: string | null | undefined) {
  if (!fecha) return '';
  const [y, m, d] = fecha.slice(0, 10).split('-');
  return d && m && y ? `${d}/${m}/${y}` : fecha;
}

/** Timestamp ISO -> 'DD/MM/YYYY HH:mm' en hora local. */
export function formatearFechaHora(fecha: string | null | undefined) {
  if (!fecha) return '';
  const f = new Date(fecha);
  if (Number.isNaN(f.getTime())) return fecha;
  const hh = String(f.getHours()).padStart(2, '0');
  const mm = String(f.getMinutes()).padStart(2, '0');
  return `${formatearFecha(fechaLocal(f))} ${hh}:${mm}`;
}

/** Mensaje legible de un error del API o de red. */
export function mensajeError(e: unknown, porDefecto = 'Ocurrio un error inesperado') {
  return e instanceof Error && e.message ? e.message : porDefecto;
}
