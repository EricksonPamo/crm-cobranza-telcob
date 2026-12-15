/**
 * Mensajes al usuario en ventana emergente.
 *
 * - `toast.success/error/info/warning(texto)`: informa y espera a que el
 *   usuario pulse Aceptar. Mantiene la firma de sonner para que las pantallas
 *   no cambien su codigo.
 * - `confirmar(texto)`: pregunta Si/No y resuelve true solo con Si.
 *
 * Los mensajes se encolan: si llegan varios seguidos se muestran uno tras otro.
 * La ventana la pinta <DialogoMensajes /> (montado una vez en App).
 */

export type TipoMensaje = 'success' | 'error' | 'info' | 'warning' | 'confirmar';

export interface Mensaje {
  id: number;
  tipo: TipoMensaje;
  titulo?: string;
  texto: string;
  textoSi?: string;
  textoNo?: string;
  resolver: (respuesta: boolean) => void;
}

let cola: Mensaje[] = [];
let siguienteId = 1;
const oyentes = new Set<() => void>();

function emitir() {
  for (const o of oyentes) o();
}

export function suscribirMensajes(oyente: () => void) {
  oyentes.add(oyente);
  return () => { oyentes.delete(oyente); };
}

/**
 * Resuelve cuando no queda ningun mensaje en pantalla ni en cola. Sirve para
 * no abrir otra ventana modal encima de un aviso (la modal bloquearia su boton).
 */
export function esperarMensajes(): Promise<void> {
  if (cola.length === 0) return Promise.resolve();
  return new Promise((resolver) => {
    const quitar = suscribirMensajes(() => {
      if (cola.length === 0) {
        quitar();
        resolver();
      }
    });
  });
}

export function mensajeActual(): Mensaje | undefined {
  return cola[0];
}

export function responderMensaje(id: number, respuesta: boolean) {
  const m = cola.find((x) => x.id === id);
  if (!m) return;
  cola = cola.filter((x) => x.id !== id);
  emitir();
  m.resolver(respuesta);
}

function encolar(datos: Omit<Mensaje, 'id' | 'resolver'>): Promise<boolean> {
  return new Promise((resolver) => {
    // Un mismo aviso repetido mientras sigue en pantalla no se apila.
    const repetido = cola.find((x) => x.tipo === datos.tipo && x.texto === datos.texto && x.tipo !== 'confirmar');
    if (repetido) { resolver(true); return; }
    cola = [...cola, { ...datos, id: siguienteId++, resolver }];
    emitir();
  });
}

function aTexto(mensaje: unknown): string {
  if (typeof mensaje === 'string') return mensaje;
  if (mensaje instanceof Error) return mensaje.message;
  return String(mensaje ?? '');
}

const avisar = (tipo: Exclude<TipoMensaje, 'confirmar'>) =>
  (mensaje: unknown, opciones?: { description?: string; titulo?: string }) =>
    encolar({
      tipo,
      titulo: opciones?.titulo,
      texto: opciones?.description ? `${aTexto(mensaje)}\n${opciones.description}` : aTexto(mensaje),
    });

/** Aviso informativo con boton Aceptar (misma firma que sonner). */
export const toast = Object.assign(avisar('info'), {
  success: avisar('success'),
  error: avisar('error'),
  info: avisar('info'),
  warning: avisar('warning'),
});

/** Pregunta Si/No. Resuelve true solo si el usuario confirma. */
export function confirmar(
  texto: string,
  opciones: { titulo?: string; textoSi?: string; textoNo?: string } = {}
): Promise<boolean> {
  return encolar({ tipo: 'confirmar', texto, ...opciones });
}
