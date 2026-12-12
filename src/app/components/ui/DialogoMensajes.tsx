import { useEffect, useSyncExternalStore } from 'react';
import { CheckCircle2, XCircle, Info, AlertTriangle, HelpCircle } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from './alert-dialog';
import { mensajeActual, responderMensaje, suscribirMensajes, toast, type TipoMensaje } from '../../lib/mensajes';

const ESTILO: Record<TipoMensaje, { titulo: string; icono: typeof Info; color: string; fondo: string; boton: string }> = {
  success: { titulo: 'Operación exitosa', icono: CheckCircle2, color: 'text-green-600', fondo: 'bg-green-100', boton: 'bg-green-600 hover:bg-green-700' },
  error: { titulo: 'No se pudo completar', icono: XCircle, color: 'text-red-600', fondo: 'bg-red-100', boton: 'bg-red-600 hover:bg-red-700' },
  warning: { titulo: 'Atención', icono: AlertTriangle, color: 'text-amber-600', fondo: 'bg-amber-100', boton: 'bg-amber-600 hover:bg-amber-700' },
  info: { titulo: 'Información', icono: Info, color: 'text-sky-600', fondo: 'bg-sky-100', boton: 'bg-sky-600 hover:bg-sky-700' },
  confirmar: { titulo: 'Confirmar', icono: HelpCircle, color: 'text-sky-600', fondo: 'bg-sky-100', boton: 'bg-sky-600 hover:bg-sky-700' },
};

/** Nombre visible del campo: su <label>, el label del bloque que lo contiene o el placeholder. */
function nombreCampo(el: HTMLElement): string {
  const porId = el.id ? document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(el.id)}"]`) : null;
  let texto = porId?.textContent ?? '';
  for (let p = el.parentElement; !texto && p && p !== document.body; p = p.parentElement) {
    texto = p.querySelector('label')?.textContent ?? '';
  }
  texto = texto.replace(/\*/g, '').replace(/:$/, '').trim();
  return texto || (el as HTMLInputElement).placeholder || 'obligatorio';
}

/**
 * Los formularios usan la validacion nativa (required, min, type=email...).
 * En lugar de la burbuja del navegador se muestra la ventana emergente con el
 * primer campo invalido, y al cerrarla el foco vuelve a ese campo.
 */
function useValidacionEnVentana() {
  useEffect(() => {
    let avisado = false;
    const alInvalido = (ev: Event) => {
      const el = ev.target as HTMLInputElement;
      ev.preventDefault();
      if (avisado) return;
      avisado = true;
      setTimeout(() => { avisado = false; }, 0);
      const texto = el.validity.valueMissing
        ? `Complete el campo "${nombreCampo(el)}".`
        : `Revise el campo "${nombreCampo(el)}": ${el.validationMessage}`;
      toast.warning(texto, { titulo: 'Faltan datos' }).then(() => setTimeout(() => el.focus(), 0));
    };
    document.addEventListener('invalid', alInvalido, true);
    return () => document.removeEventListener('invalid', alInvalido, true);
  }, []);
}

/** Ventana emergente unica para avisos y confirmaciones (ver lib/mensajes). */
export function DialogoMensajes() {
  useValidacionEnVentana();
  const m = useSyncExternalStore(suscribirMensajes, mensajeActual);
  if (!m) return null;

  const e = ESTILO[m.tipo];
  const Icono = e.icono;
  const esConfirmacion = m.tipo === 'confirmar';

  return (
    <AlertDialog
      key={m.id}
      open
      onOpenChange={(abierto) => { if (!abierto) responderMensaje(m.id, false); }}
    >
      <AlertDialogContent className="z-[100] sm:max-w-md">
        <AlertDialogHeader>
          <div className="flex items-start gap-3">
            <div className={`rounded-full p-2 ${e.fondo}`}>
              <Icono className={`h-5 w-5 ${e.color}`} />
            </div>
            <div className="flex-1 space-y-1 text-left">
              <AlertDialogTitle className="text-base">{m.titulo ?? e.titulo}</AlertDialogTitle>
              <AlertDialogDescription className="whitespace-pre-line text-sm text-slate-600">
                {m.texto}
              </AlertDialogDescription>
            </div>
          </div>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {esConfirmacion && (
            <AlertDialogCancel onClick={() => responderMensaje(m.id, false)}>
              {m.textoNo ?? 'No'}
            </AlertDialogCancel>
          )}
          <AlertDialogAction
            autoFocus
            className={`text-white ${e.boton}`}
            onClick={() => responderMensaje(m.id, true)}
          >
            {esConfirmacion ? (m.textoSi ?? 'Sí') : 'Aceptar'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
