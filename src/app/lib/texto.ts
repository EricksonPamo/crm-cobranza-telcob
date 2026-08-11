/**
 * Normaliza un texto para compararlo: minusculas, sin tildes ni diacriticos y
 * sin espacios sobrantes.
 *
 *   raizTexto('Campaña')  // 'campana'
 *   raizTexto(' PERSONA ') // 'persona'
 */
export function raizTexto(valor?: string | null): string {
  return (valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Compara el nombre de un tipo de cargue contra una raiz, tolerando singular,
 * plural y tildes.
 *
 * Hace falta porque `cargue_tipo.nombre` guarda 'Persona', 'Pago' y 'Campana'
 * (singular, sin tilde) mientras que varias pantallas comparaban contra
 * 'personas', 'pagos' o 'campañas'. Ninguna de esas igualdades se cumplia
 * nunca, asi que las columnas y pestañas que dependian de ellas quedaban
 * siempre vacias u ocultas.
 *
 *   esTipoCargue('Personas', 'persona')  // true
 *   esTipoCargue('Campaña',  'campana')  // true
 */
export function esTipoCargue(nombre: string | null | undefined, raiz: string): boolean {
  return raizTexto(nombre).startsWith(raiz);
}
