// Utilidades compartidas por las pantallas de listados de Cobranza
// (Gestiones, Pre-Acuerdos, Acuerdos y Cuotas).
import { useEffect, useState } from 'react';
import { getProductos, type Pagina, type Producto } from './db';

/** Maximo de registros que una busqueda trae a la tabla de la pantalla. */
export const MAXIMO_REGISTROS_LISTADO = 2000;

/**
 * Recorre las paginas por cursor del API hasta agotar los resultados o llegar
 * al maximo. Los filtros de columna y la paginacion de la tabla trabajan sobre
 * lo cargado, sin volver a consultar al servidor.
 */
export async function cargarPaginas<T>(
  pedir: (cursor: string | null) => Promise<Pagina<T>>,
  maximo = MAXIMO_REGISTROS_LISTADO
): Promise<{ datos: T[]; truncado: boolean }> {
  const datos: T[] = [];
  let cursor: string | null = null;
  do {
    const pagina = await pedir(cursor);
    datos.push(...pagina.datos);
    cursor = pagina.cursor;
  } while (cursor && datos.length < maximo);
  return { datos: datos.slice(0, maximo), truncado: Boolean(cursor) || datos.length > maximo };
}

/** Productos activos para el filtro "Producto" de las pantallas. */
export function useProductosActivos() {
  const [productos, setProductos] = useState<Producto[]>([]);
  useEffect(() => {
    let vigente = true;
    getProductos()
      .then((lista) => {
        if (vigente) setProductos(lista.filter((p) => p.estado === 'activo'));
      })
      .catch(() => undefined);
    return () => {
      vigente = false;
    };
  }, []);
  return productos;
}

/** Valores distintos y ordenados de un campo, para los filtros de columna. */
export function valoresUnicos<T>(filas: T[], campo: (fila: T) => string | null | undefined) {
  return [...new Set(filas.map(campo).filter((v): v is string => Boolean(v)))].sort();
}
