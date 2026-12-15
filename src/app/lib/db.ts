const API_BASE = import.meta.env.VITE_API_URL || '/api';

/** Error del API con el codigo HTTP, para poder distinguir 401/403/409. */
export class ApiError extends Error {
  status: number;
  detalle?: unknown;

  constructor(status: number, mensaje: string, detalle?: unknown) {
    super(mensaje);
    this.name = 'ApiError';
    this.status = status;
    this.detalle = detalle;
  }
}

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    // La sesion viaja en una cookie httpOnly; sin esto no se envia cuando
    // VITE_API_URL apunta a otro origen.
    credentials: 'include',
    ...options,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiError(res.status, err.error || `API error: ${res.status}`, err.detalle);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

async function apiPost<T>(path: string, body: unknown): Promise<T> {
  return apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) });
}

async function apiPut<T>(path: string, body: unknown): Promise<T> {
  return apiFetch<T>(path, { method: 'PUT', body: JSON.stringify(body) });
}

async function apiDelete<T>(path: string, body?: unknown): Promise<T> {
  return apiFetch<T>(path, {
    method: 'DELETE',
    body: body ? JSON.stringify(body) : undefined,
  });
}

// =====================================================
// TIPOS
// =====================================================

export interface PerfilUsuario {
  id: string;
  username: string;
  password_hash: string;
  nombre_completo: string;
  email: string;
  telefono: string | null;
  tipo_usuario: string;
  estado: string;
  ultimo_acceso: string | null;
  fecha_creacion: string;
  fecha_actualizacion: string;
}

export interface Empresa {
  idempresa: string;
  razonsocial: string;
  ruc: string;
  telefono: string | null;
  direccion: string | null;
  email: string | null;
  descripcion: string | null;
  logo: string | null;
  fechacreacion: string;
  idusuario: string;
  /** Nombre del usuario que creo el registro; lo resuelve el servidor. */
  usuarionombre: string | null;
  fechamodificacion: string | null;
  idusuariomod: string;
  estado: string;
}

export interface Producto {
  idproducto: string;
  nombre: string;
  idempresa: string;
  empresanombre: string;
  fechacreacion: string;
  idusuario: string;
  /** Nombre del usuario que creo el registro; lo resuelve el servidor. */
  usuarionombre: string | null;
  fechamodificacion: string | null;
  idusuariomod: string;
  estado: string;
}

export interface Base {
  idbase: string;
  nombre: string;
  alias: string | null;
  idproducto: string;
  productonombre: string;
  idcarguegestionar: number | null;
  maximocuotas: number | null;
  fechacreacion: string;
  idusuario: string;
  /** Nombre del usuario que creo el registro; lo resuelve el servidor. */
  usuarionombre: string | null;
  fechamodificacion: string | null;
  idusuariomod: string;
  estado: string;
}

export interface CargueTipo {
  idtipocargue: string;
  nombre: string;
  estado: string;
}

export interface Origen {
  idorigen: string;
  nombre: string;
  estado: string;
}

export interface TelefonoPreview {
  totalFilas: number;
  telefonosExistentes: number;
  telefonosNuevos: number;
  relacionesExistentes: number;
  relacionesNuevas: number;
}

export interface TelefonoUploadResult {
  success: boolean;
  telefonosInsertados: number;
  relacionesInsertadas: number;
  relacionesDuplicadas: number;
}

export interface RetiroTipo {
  idretirotipo: string;
  nombre: string;
  estado: string;
}

export interface RetiroPreview {
  totalFilas: number;
  retirosValidos: number;
  retirosInvalidos: number;
}

export interface RetiroUploadResult {
  success: boolean;
  retirosInsertados: number;
}

export interface Cargue {
  idcargue: number;
  idtipocargue: string;
  idbase: string;
  nombre?: string;
  nombrearchivo: string;
  cantidadregistros: number;
  fechacreacion: string;
  idusuario: string;
  fechamodificacion: string | null;
  idusuariomod: string | null;
  estado: string;
  productoNombre?: string;
  baseNombre?: string;
  tipoCargueNombre: string;
  usuarioNombre: string;
}

export interface TablaDef {
  idtabla: string;
  nombre: string;
  estado: string;
}

export interface DatoTipo {
  idtipodato: string;
  nombre: string;
  estado: string;
}

export interface TablaColumna {
  idhomologacion: string;
  idtipocargue: string;
  idtabla: string;
  nombreColumna: string;
  idtipoDato: string;
  esobligatorio: boolean;
  esfiltro: boolean;
  tipoCargueNombre: string;
  tablaNombre: string;
  tipoDatoNombre: string;
}

export interface ProductoHomologacion {
  idproducto: string;
  idhomologacion: string;
  idtipocargue: string;
  idtabla: string;
  nombreColumna: string;
  tipoDato: string;
  obligatorio: boolean;
  filtro: boolean;
  nombreCampoOrigen: string | null;
  nombreAliasOrigen: string | null;
  idtipodatoficha: string | null;
  idsegmentoficha: string | null;
  esvisible: boolean;
  ordenvisualizacion: number;
  fecha_creacion: string;
  idusuariocrea: string;
  fechamodificacion: string | null;
  idusuariomod: string | null;
  estado: string;
  productoNombre: string;
  tipoCargueNombre: string;
  tablaNombre: string;
  tipoDatoNombre: string;
  tipoDatoFichaNombre: string | null;
  segmentoFichaNombre: string | null;
}

export interface FichaTipoDato {
  idtipodatoficha: string;
  nombre: string;
  estado: string;
}

export interface FichaSegmento {
  idsegmentoficha: string;
  idtipodatoficha: string;
  nombre: string;
  ordenvisualizacion: number;
  estado: string;
}

export type ProductoHomologacionInput = Omit<ProductoHomologacion,
  'fecha_creacion' | 'fechamodificacion' | 'productoNombre' | 'tipoCargueNombre' | 'tablaNombre' | 'tipoDatoNombre' | 'tipoDatoFichaNombre' | 'segmentoFichaNombre'
>;

// =====================================================
// TEST CONNECTION
// =====================================================

export async function testConnection() {
  try {
    const result = await apiFetch<{ success: boolean; time: string }>('/test-connection');
    console.log('Conexión exitosa:', result.time);
    return true;
  } catch (error) {
    console.error('Error conectando:', error);
    return false;
  }
}

// =====================================================
// USUARIOS
// =====================================================

export async function getUsuarios() {
  return apiFetch<PerfilUsuario[]>('/usuarios');
}

export async function getUsuarioById(id: string) {
  return apiFetch<PerfilUsuario>(`/usuarios/id/${id}`);
}

export async function getUsuarioByUsername(username: string) {
  return apiFetch<PerfilUsuario>(`/usuarios/username/${encodeURIComponent(username)}`);
}

export async function createUsuario(data: Omit<PerfilUsuario, 'id' | 'password_hash' | 'fecha_creacion' | 'fecha_actualizacion' | 'ultimo_acceso'> & { password: string }) {
  return apiPost<PerfilUsuario>('/usuarios', data);
}

export async function updateUsuario(id: string, data: Partial<PerfilUsuario>) {
  return apiPut<PerfilUsuario>(`/usuarios/${id}`, data);
}

export async function deleteUsuario(id: string) {
  return apiDelete<void>(`/usuarios/${id}`);
}

/** Reseteo de contrasena por un administrador. */
export async function cambiarPasswordUsuario(id: string, password: string) {
  return apiPut<{ success: boolean }>(`/usuarios/${id}/password`, { password });
}

// =====================================================
// EMPRESAS
// =====================================================

export async function getEmpresas() {
  return apiFetch<Empresa[]>('/empresas');
}

export async function getEmpresaById(idempresa: string) {
  return apiFetch<Empresa>(`/empresas/${idempresa}`);
}

export async function getEmpresaByRuc(ruc: string) {
  return apiFetch<Empresa>(`/empresas/ruc/${encodeURIComponent(ruc)}`);
}

export async function createEmpresa(data: Omit<Empresa, 'idempresa' | 'fechacreacion' | 'fechamodificacion'>) {
  return apiPost<Empresa>('/empresas', data);
}

export async function updateEmpresa(idempresa: string, data: Partial<Empresa>, idusuariomod: string) {
  return apiPut<Empresa>(`/empresas/${idempresa}`, { ...data, idusuariomod });
}

export async function deleteEmpresa(idempresa: string, idusuariomod: string) {
  return apiDelete<void>(`/empresas/${idempresa}`, { idusuariomod });
}

// =====================================================
// PRODUCTOS
// =====================================================

export async function getProductos() {
  return apiFetch<Producto[]>('/productos');
}

export async function getProductoById(idproducto: string) {
  return apiFetch<Producto>(`/productos/${idproducto}`);
}

export async function createProducto(data: Omit<Producto, 'idproducto' | 'fechacreacion' | 'fechamodificacion'>) {
  return apiPost<Producto>('/productos', data);
}

export async function updateProducto(idproducto: string, data: Partial<Producto>, idusuariomod: string) {
  return apiPut<Producto>(`/productos/${idproducto}`, { ...data, idusuariomod });
}

export async function deleteProducto(idproducto: string, idusuariomod: string) {
  return apiDelete<void>(`/productos/${idproducto}`, { idusuariomod });
}

// =====================================================
// BASES
// =====================================================

export async function getBases() {
  return apiFetch<Base[]>('/bases');
}

export async function getBaseById(idbase: string) {
  return apiFetch<Base>(`/bases/${idbase}`);
}

export async function createBase(data: Omit<Base, 'idbase' | 'fechacreacion' | 'fechamodificacion'>) {
  return apiPost<Base>('/bases', data);
}

export async function updateBase(idbase: string, data: Partial<Base>, idusuariomod: string) {
  return apiPut<Base>(`/bases/${idbase}`, { ...data, idusuariomod });
}

export async function deleteBase(idbase: string, idusuariomod: string) {
  return apiDelete<void>(`/bases/${idbase}`, { idusuariomod });
}

// =====================================================
// CARGUE TIPO
// =====================================================

export async function getCargueTipos() {
  return apiFetch<CargueTipo[]>('/cargue-tipos');
}

// =====================================================
// ORIGEN
// =====================================================

export async function getOrigenes() {
  return apiFetch<Origen[]>('/origenes');
}

// =====================================================
// TELEFONOS
// =====================================================

export async function previewTelefonos(idorigen: string, telefonos: { identificacion: string; telefono: string }[]) {
  return apiPost<TelefonoPreview>('/telefonos/preview', { idorigen, telefonos });
}

export async function uploadTelefonos(data: {
  idcargue: number;
  idorigen: string;
  idusuario: string;
  telefonos: { identificacion: string; telefono: string }[];
}) {
  return apiPost<TelefonoUploadResult>('/telefonos/upload', data);
}

// =====================================================
// RETIRO TIPO
// =====================================================

export async function getRetiroTipos() {
  return apiFetch<RetiroTipo[]>('/retiro-tipos');
}

// =====================================================
// RETIROS
// =====================================================

export async function previewRetiro(idretirotipo: string, retiros: { valor: string; motivo: string }[]) {
  return apiPost<RetiroPreview>('/retiros/preview', { idretirotipo, retiros });
}

export async function uploadRetiro(data: {
  idcargue: number;
  idretirotipo: string;
  idusuario: string;
  retiros: { valor: string; motivo: string }[];
}) {
  return apiPost<RetiroUploadResult>('/retiros/upload', data);
}

// =====================================================
// TABLA
// =====================================================

export async function getTablas() {
  return apiFetch<TablaDef[]>('/tablas');
}

// =====================================================
// DATO TIPO
// =====================================================

export async function getDatoTipos() {
  return apiFetch<DatoTipo[]>('/dato-tipos');
}

// =====================================================
// FICHA TIPO DATO
// =====================================================

export async function getFichaTipoDato() {
  return apiFetch<FichaTipoDato[]>('/ficha-tipo-dato');
}

// =====================================================
// FICHA SEGMENTO
// =====================================================

export async function getFichaSegmento(idtipodatoficha?: string) {
  const path = idtipodatoficha
    ? `/ficha-segmento?idtipodatoficha=${idtipodatoficha}`
    : '/ficha-segmento';
  return apiFetch<FichaSegmento[]>(path);
}

// =====================================================
// TABLA COLUMNA
// =====================================================

export async function getTablaColumnaByTipoCargue(idtipocargue: string) {
  return apiFetch<TablaColumna[]>(`/tabla-columna/${idtipocargue}`);
}

// =====================================================
// PRODUCTO HOMOLOGACION
// =====================================================

/**
 * Listado de homologaciones. Sin filtros el servidor devuelve hasta 5.000
 * filas; con muchos productos conviene acotar por producto o tipo de cargue.
 */
export async function getProductoHomologaciones(filtros: {
  idproducto?: string;
  idtipocargue?: string;
  estado?: string;
  limit?: number;
} = {}) {
  const params = new URLSearchParams();
  for (const [clave, valor] of Object.entries(filtros)) {
    if (valor !== undefined && valor !== null && valor !== '') params.set(clave, String(valor));
  }
  const query = params.toString();
  return apiFetch<ProductoHomologacion[]>(
    `/producto-homologacion${query ? `?${query}` : ''}`
  );
}

export async function createProductoHomologacionBatch(records: ProductoHomologacionInput[]) {
  return apiPost<ProductoHomologacion[]>('/producto-homologacion/batch', records);
}

export async function updateProductoHomologacion(
  idproducto: string,
  idhomologacion: string,
  data: Partial<Pick<ProductoHomologacion, 'obligatorio' | 'filtro' | 'nombreCampoOrigen' | 'nombreAliasOrigen' | 'idtipodatoficha' | 'idsegmentoficha' | 'esvisible' | 'ordenvisualizacion' | 'estado'>>,
  idusuariomod: string
) {
  return apiPut<ProductoHomologacion>(`/producto-homologacion/${idproducto}/${idhomologacion}`, { ...data, idusuariomod });
}

export async function deleteProductoHomologacion(idproducto: string, idhomologacion: string, idusuariomod: string) {
  return apiDelete<void>(`/producto-homologacion/${idproducto}/${idhomologacion}`, { idusuariomod });
}

export async function getProductoHomologacionByProductoTipo(idproducto: string, idtipocargue: string) {
  return apiFetch<ProductoHomologacion[]>(`/producto-homologacion/${idproducto}/${idtipocargue}`);
}

// =====================================================
// CARGUES
// =====================================================

export async function getCarguesByProducto(idproducto: string) {
  return apiFetch<Cargue[]>(`/cargues/${idproducto}`);
}

export async function createCargue(data: {
  idtipocargue: string;
  idbase: string;
  nombrearchivo: string;
  cantidadregistros: number;
  idusuario: string;
  idusuariomod: string;
  estado: string;
}) {
  return apiPost<{ idcargue: number }>('/cargues', data);
}

export async function inactivateCarguesByTipoCargue(idbase: string, idtipocargue: string, excludeIdcargue: number, idusuariomod: string) {
  return apiPut<void>('/cargues/inactivate', { idbase, idtipocargue, excludeIdcargue, idusuariomod });
}

export async function updateBaseCargueGestionar(idbase: string, idcarguegestionar: number | null, idusuariomod: string) {
  return apiPut<void>(`/bases/${idbase}/cargue-gestionar`, { idcarguegestionar, idusuariomod });
}

export async function getCarguesActivosPersona(idbase: string) {
  return apiFetch<{ idcargue: number; nombrearchivo: string; cantidadregistros: number }[]>(`/cargues-activos-persona/${idbase}`);
}

export async function getCarguesByBase(idbase: string) {
  return apiFetch<Cargue[]>(`/cargues/by-base/${idbase}`);
}

export async function toggleCargueEstado(idcargue: number, estado: string, idusuariomod: string) {
  return apiPut<Cargue>(`/cargues/${idcargue}/estado`, { estado, idusuariomod });
}

// =====================================================
// BATCH INSERT: Personas
// =====================================================

export async function batchInsertPersonas(
  rows: Record<string, any>[],
  batchSize = 200,
  onProgress?: (done: number, total: number) => void
): Promise<void> {
  if (rows.length === 0) return;

  const chunkSize = 5000;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const res = await apiPost<{ success: boolean; inserted: number }>('/personas/batch', {
      rows: chunk,
      batchSize,
    });
    const inserted = Math.min(i + chunkSize, rows.length);
    onProgress?.(inserted, rows.length);
  }
}

export async function getPersonasIdByCargue(idcargue: number) {
  return apiFetch<{ idpersona: string; identificacion: string }[]>(`/personas/by-cargue/${idcargue}`);
}

export async function batchInsertPagos(
  rows: Record<string, any>[],
  batchSize = 200,
  onProgress?: (done: number, total: number) => void
): Promise<void> {
  if (rows.length === 0) return;

  const chunkSize = 5000;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    await apiPost<{ success: boolean; inserted: number }>('/pagos/batch', {
      rows: chunk,
      batchSize,
    });
    const inserted = Math.min(i + chunkSize, rows.length);
    onProgress?.(inserted, rows.length);
  }
}

export async function batchInsertCampanas(
  rows: Record<string, any>[],
  batchSize = 200,
  onProgress?: (done: number, total: number) => void
): Promise<void> {
  if (rows.length === 0) return;

  const chunkSize = 5000;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    await apiPost<{ success: boolean; inserted: number }>('/campanas/batch', {
      rows: chunk,
      batchSize,
    });
    const inserted = Math.min(i + chunkSize, rows.length);
    onProgress?.(inserted, rows.length);
  }
}

export async function getPagosIdByCargue(idcargue: number) {
  return apiFetch<{ idpago: string; identificacion: string }[]>(`/pagos/by-cargue/${idcargue}`);
}

export async function getCampanasIdByCargue(idcargue: number) {
  return apiFetch<{ idcampana: string; identificacion: string }[]>(`/campanas/by-cargue/${idcargue}`);
}

/**
 * Bases de un producto. Por defecto solo las activas; con `estado: 'todos'`
 * incluye tambien las inactivas.
 */
export async function getBasesByProducto(idproducto: string, estado?: string) {
  const query = estado ? `?estado=${encodeURIComponent(estado)}` : '';
  return apiFetch<Base[]>(`/bases/producto/${idproducto}${query}`);
}

// =====================================================
// RAZON NO PAGO
// =====================================================

export interface RazonNoPago {
  idrazonnopago: string;
  nombre: string;
  fechacreacion: string;
  idusuario: string;
  fechamodificacion: string | null;
  idusuariomod: string;
  estado: string;
}

export async function getRazonNoPago() {
  return apiFetch<RazonNoPago[]>('/razon-nopago');
}

// =====================================================
// VINCULO
// =====================================================

export interface Vinculo {
  idvinculo: string;
  nombre: string;
  fechacreacion: string;
  idusuario: string;
  fechamodificacion: string | null;
  idusuariomod: string;
  estado: string;
}

export async function getVinculos() {
  return apiFetch<Vinculo[]>('/vinculos');
}

// =====================================================
// TIPIFICACION VINCULO
// =====================================================

export interface TipificacionVinculo {
  idtipificacion: string;
  idvinculo: string;
  vinculo_nombre: string;
  fechacreacion: string;
  idusuario: string;
  estado: string;
}

export async function getTipificacionVinculos(idtipificacion: string) {
  return apiFetch<TipificacionVinculo[]>(`/tipificacion-vinculo/${idtipificacion}`);
}

// =====================================================
// CANAL COMUNICACION
// =====================================================

export interface CanalComunicacion {
  idcanalcomunicacion: string;
  nombre: string;
  fechacreacion: string;
  idusuario: string;
  fechamodificacion: string | null;
  idusuariomod: string;
  estado: string;
}

export async function getCanalComunicacion() {
  return apiFetch<CanalComunicacion[]>('/canal-comunicacion');
}

// =====================================================
// TIPIFICACION TIPO
// =====================================================

export interface TipificacionTipo {
  idtipotipificacion: string;
  codtipotipificacion: string;
  nombre: string;
  fechacreacion: string;
  idusuario: string;
  fechamodificacion: string | null;
  idusuariomod: string;
  estado: string;
}

export async function getTipificacionTipo() {
  return apiFetch<TipificacionTipo[]>('/tipificacion-tipo');
}

// =====================================================
// TIPIFICACION
// =====================================================

export interface TipificacionRecord {
  idtipificacion: string;
  idcanalcomunicacion: string;
  idtipotipificacion: string;
  canal_nombre: string;
  tipo_nombre: string;
  tipo_codigo: string;
  codaccion: string | null;
  accion: string | null;
  codresultado: string | null;
  resultado: string | null;
  resultado1: string | null;
  resultado2: string | null;
  resultado3: string | null;
  resultado4: string | null;
  resultado5: string | null;
  destacado: string;
  mostrarweb: string;
  peso: number;
  disponeregla: string;
  tienerazonnopago: boolean;
  fechacreacion: string;
  idusuario: string;
  fechamodificacion: string | null;
  idusuariomod: string;
  estado: string;
  idproducto?: string | null;
  mostrarvinculo?: boolean | null;
}

export async function getTipificaciones() {
  return apiFetch<TipificacionRecord[]>('/tipificacion');
}

export async function getTipificacionesByProducto(idproducto: string, opciones: { inactivas?: boolean } = {}) {
  return apiFetch<TipificacionRecord[]>(
    `/tipificacion/producto/${idproducto}${opciones.inactivas ? '?inactivas=1' : ''}`
  );
}

export interface TipificacionImportRow {
  CANAL_COMUNICACION: string;
  TIPO_TIPIFICACION: string;
  CODACCION: string;
  ACCION: string;
  CODRESULTADO: string;
  RESULTADO: string;
  RESULTADO1: string;
  RESULTADO2: string;
  RESULTADO3: string;
  RESULTADO4: string;
  RESULTADO5: string;
  DESTACADO: string;
  MOSTRAR_WEB: string;
  PESO: string;
  DISPONEREGLA: string;
}

export interface TipificacionImportResult {
  success: boolean;
  inserted: number;
  skipped?: number;
  warnings?: string[];
  canalesCreated?: number;
  tiposCreated?: number;
}

export async function importTipificacion(
  idproducto: string,
  idusuario: string,
  rows: TipificacionImportRow[]
): Promise<TipificacionImportResult> {
  return apiPost<TipificacionImportResult>('/tipificacion/import', { idproducto, idusuario, rows });
}

export interface TipificacionRazonNoPago {
  idtipificacion: string;
  idrazonnopago: string;
  razon_nombre: string;
  fechacreacion: string;
  idusuario: string;
  estado: string;
}

export async function createTipificacion(data: {
  idcanalcomunicacion: string;
  idtipotipificacion: string;
  codaccion?: string;
  accion?: string;
  codresultado?: string;
  resultado?: string;
  resultado1?: string;
  resultado2?: string;
  resultado3?: string;
  resultado4?: string;
  resultado5?: string;
  destacado?: string;
  mostrarweb?: string;
  peso?: number;
  disponeregla?: string;
  tienerazonnopago?: boolean;
  idusuario: string;
  estado?: string;
  idproducto?: string | null;
  mostrarvinculo?: boolean;
  razonesNoPago?: string[];
  vinculos?: string[];
}) {
  return apiPost<TipificacionRecord>('/tipificacion', data);
}

export async function getTipificacionRazonesNoPago(idtipificacion: string) {
  return apiFetch<TipificacionRazonNoPago[]>(`/tipificacion-razonnopago/${idtipificacion}`);
}

export async function updateTipificacion(idtipificacion: string, data: Partial<TipificacionRecord> & {
  razonesNoPago?: string[];
  vinculos?: string[];
}) {
  return apiPut<TipificacionRecord>(`/tipificacion/${idtipificacion}`, data);
}

export async function deleteTipificacion(idtipificacion: string) {
  return apiDelete<{ success: boolean }>(`/tipificacion/${idtipificacion}`);
}

export async function addTipificacionVinculo(idtipificacion: string, idvinculo: string) {
  return apiPost<{ success: boolean }>('/tipificacion-vinculo', { idtipificacion, idvinculo });
}

export async function addTipificacionRazonNoPago(idtipificacion: string, idrazonnopago: string) {
  return apiPost<{ success: boolean }>('/tipificacion-razonnopago', { idtipificacion, idrazonnopago });
}

// =====================================================
// SESION
// =====================================================

export interface UsuarioSesion {
  id: string;
  username: string;
  nombre_completo: string;
  email: string;
  telefono?: string | null;
  tipo_usuario: string;
  estado: string;
}

export async function login(username: string, password: string) {
  return apiPost<UsuarioSesion>('/login', { username, password });
}

export async function logout() {
  return apiPost<{ success: boolean }>('/logout', {});
}

/** Perfil de la sesion vigente. Lanza ApiError 401 si no hay sesion. */
export async function getSesionActual() {
  return apiFetch<UsuarioSesion>('/me');
}

export async function cambiarPassword(passwordActual: string, passwordNueva: string) {
  return apiPost<{ success: boolean }>('/cambiar-password', { passwordActual, passwordNueva });
}

// =====================================================
// COBRANZA
// =====================================================

/**
 * Respuesta paginada. La paginacion es keyset: `cursor` lleva los valores de
 * la ultima fila devuelta y se pasa tal cual en la siguiente peticion.
 * `cursor: null` significa que no hay mas paginas.
 */
export interface Pagina<T> {
  datos: T[];
  cursor: string | null;
}

type ValorFiltro = string | number | boolean | string[] | null | undefined;

function qs(filtros: Record<string, ValorFiltro>): string {
  const params = new URLSearchParams();
  for (const [clave, valor] of Object.entries(filtros)) {
    if (valor === undefined || valor === null || valor === '') continue;
    if (Array.isArray(valor)) {
      if (valor.length > 0) params.set(clave, valor.join(','));
    } else {
      params.set(clave, String(valor));
    }
  }
  const texto = params.toString();
  return texto ? `?${texto}` : '';
}

// ---------- Cuentas ----------

export interface CuentaGestion {
  idcuenta: string;
  idproducto: string;
  idbase: string;
  identificacion: string;
  cuenta: string;
  tipodocumento: string | null;
  nombrecompleto: string | null;
  producto_nombre: string | null;
  subproducto: string | null;
  moneda: string | null;
  deudatotal: string | null;
  interes: string | null;
  cancelaciondeuda: string | null;
  diasmora: number | null;
  fechacastigo: string | null;
  total_gestiones: number;
  fecha_ultima_gestion: string | null;
  fecha_mejor_gestion: string | null;
  fecha_ultimo_pago: string | null;
  monto_ultimo_pago: string | null;
  idacuerdo_vigente: string | null;
  idpersona: string | null;
  estado: string;
  producto: string;
  ultima_gestion: string | null;
  mejor_gestion: string | null;
  idagente: string | null;
  agente: string | null;
  /** Ultimos acuerdos de la cuenta (el vigente primero). */
  acuerdos?: AcuerdoResumenCuenta[];
}

export interface AcuerdoResumenCuenta {
  idacuerdo: string;
  tipo: 'acuerdo' | 'pre-acuerdo';
  estadoacuerdo: string;
  codtipotipificacion: string | null;
  tipo_acuerdo: string | null;
  tipificacion: string | null;
  montonegociado: number | string | null;
  cantidadcuotas: number | null;
  moneda: string | null;
  fechacreacion: string;
  vigente: boolean;
}

export interface FiltrosCuentas {
  idproducto?: string[];
  identificacion?: string;
  cuenta?: string;
  nombre?: string;
  telefono?: string;
  estado?: string;
  idbase?: string;
  idusuario?: string;
  limit?: number;
  cursor?: string | null;
}

export async function getCuentas(filtros: FiltrosCuentas) {
  return apiFetch<Pagina<CuentaGestion>>(`/cuentas${qs(filtros as Record<string, ValorFiltro>)}`);
}

export async function getCuenta(idcuenta: string) {
  return apiFetch<CuentaGestion>(`/cuentas/${idcuenta}`);
}

// ---------- Ficha ----------

export interface ConfigProducto {
  tiempo_gestion_seg: number;
  alerta_seg: number;
  max_fichas_abiertas: number;
  max_cuotas_reprogramacion: number;
  meta_gestiones: number;
  meta_contactos: number;
  meta_compromisos: number;
  meta_monto_compromisos: number;
  meta_monto_pagos: number;
}

export interface FichaPersona {
  tipodocumento: string | null;
  identificacion: string;
  nombrecompleto: string | null;
  nombre: string | null;
  apellido: string | null;
  fechanacimiento: string | null;
  edad: number | null;
  estadocivil: string | null;
  correo: string | null;
  direccion: string | null;
  departamento: string | null;
  provincia: string | null;
  distrito: string | null;
  profesion: string | null;
  sueldo: string | null;
}

/** Un dato personal configurado en la plantilla, ya con su valor. */
export interface FichaDatoPersonal {
  grupo: string;
  etiqueta: string;
  campo: string;
  valor: unknown;
}

/** Columna que la plantilla manda mostrar en Cuentas o Campanas. */
export interface FichaColumna {
  campo: string;
  etiqueta: string;
  tipodato: string | null;
}

export interface FichaCuentaResumen {
  idcuenta: string;
  cuenta: string;
  producto: string | null;
  subproducto: string | null;
  moneda: string | null;
  deudatotal: string | null;
  diasmora: number | null;
  fechacastigo: string | null;
  interes: string | null;
  cancelaciondeuda: string | null;
  fecha_ultimo_pago: string | null;
  monto_ultimo_pago: string | null;
  idacuerdo_vigente: string | null;
  datos: Record<string, unknown> | null;
}

export interface FichaCampana {
  idcampana: string;
  cuenta: string | null;
  porcentaje: string | null;
  montocampana: string | null;
  detalle: string | null;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  datos: Record<string, unknown> | null;
}

export interface FichaAcuerdoVigente {
  idacuerdo: string;
  tipo: 'pre-acuerdo' | 'acuerdo';
  idcuenta: string;
  cuenta: string;
  telefono: string | null;
  moneda: string | null;
  montonegociado: string;
  cantidadcuotas: number;
  fechacompromiso: string | null;
  estadoacuerdo: EstadoAcuerdo;
  fechacreacion: string;
  idtipificacion: string;
  tipificacion: string | null;
  tipo_tipificacion: string;
  cuotas_total: number;
  cuotas_pagadas: number;
  cuotas_vencidas: number;
  proxima_cuota: string | null;
  monto_pagado: string;
}

export interface FichaPago {
  idpago: string;
  cuenta: string | null;
  producto: string | null;
  fechapago: string | null;
  moneda: string | null;
  montopago: string | null;
}

export interface FichaCancelacion {
  idcuenta: string;
  cuenta: string;
  producto: string | null;
  moneda: string | null;
  deudatotal: string | null;
  motivo: string;
  fecha: string;
}

export interface FichaRetiro {
  idretiro: string;
  tipo_retiro: string;
  valor: string;
  motivo: string | null;
  fechacreacion: string;
}

export interface FichaHistorialAcuerdo {
  idacuerdo: string;
  idcuenta: string;
  cuenta: string;
  tipo: 'pre-acuerdo' | 'acuerdo';
  telefono: string | null;
  montonegociado: string;
  cantidadcuotas: number;
  fechacreacion: string;
  estadoacuerdo: EstadoAcuerdo;
  estado_vigente_previo: EstadoAcuerdo | null;
  tipificacion: string | null;
  tipo_tipificacion: string;
  agente: string;
}

export interface Ficha {
  cuenta: CuentaGestion;
  config: ConfigProducto;
  persona: FichaPersona | null;
  datosPersonales: FichaDatoPersonal[];
  columnasCuenta: FichaColumna[];
  columnasCampana: FichaColumna[];
  cuentasDelDeudor: FichaCuentaResumen[];
  campanas: FichaCampana[];
  acuerdosVigentes: FichaAcuerdoVigente[];
  pagos: FichaPago[];
  cancelaciones: FichaCancelacion[];
  retiros: FichaRetiro[];
  historialAcuerdos: FichaHistorialAcuerdo[];
}

/** Todo lo que la Ficha de Gestion necesita, en una sola peticion. */
export async function getFicha(idcuenta: string) {
  return apiFetch<Ficha>(`/ficha/${idcuenta}`);
}

export interface TipificacionFicha {
  idtipificacion: string;
  codtipotipificacion: 'CD' | 'CI' | 'NC' | 'PP' | 'CV' | 'PA' | 'PG' | string;
  idtipotipificacion: string;
  tipo: string;
  idcanalcomunicacion: string;
  canal: string;
  codaccion: string | null;
  accion: string | null;
  codresultado: string | null;
  resultado: string | null;
  peso: number;
  destacado: boolean;
  mostrarvinculo: boolean;
  tienerazonnopago: boolean;
  maxcuotas: number | null;
  permite_adjunto: boolean;
  adjunto_obligatorio: boolean;
  razones: { id: string; nombre: string }[];
  vinculos: { id: string; nombre: string }[];
}

export interface CatalogosFicha {
  tipificaciones: TipificacionFicha[];
  porTipo: Record<string, TipificacionFicha[]>;
  config: ConfigProducto;
}

/** Tipificaciones que el agente puede usar en esta cuenta, con sus reglas. */
export async function getCatalogosFicha(idcuenta: string) {
  return apiFetch<CatalogosFicha>(`/ficha/${idcuenta}/catalogos`);
}

export interface BloqueoFicha {
  propio: boolean;
  token: string;
  expira_en: string;
}

export interface FichaAbierta {
  idcuenta: string;
  cuenta: string;
  identificacion: string;
  nombrecompleto: string | null;
  producto: string | null;
  fechacreacion: string;
  expira_en: string;
}

/**
 * Toma el bloqueo exclusivo de la ficha. Lanza ApiError 409 si otro agente la
 * tiene abierta, o si el usuario ya alcanzo su maximo de fichas abiertas
 * (`detalle.motivo === 'limite_fichas'`, con la lista en `detalle.abiertas`).
 */
export async function bloquearFicha(idcuenta: string) {
  return apiPost<BloqueoFicha>(`/ficha/${idcuenta}/bloqueo`, {});
}

export async function renovarBloqueoFicha(idcuenta: string) {
  return apiPut<{ expira_en: string }>(`/ficha/${idcuenta}/bloqueo`, {});
}

export async function liberarBloqueoFicha(idcuenta: string) {
  return apiDelete<{ success: boolean }>(`/ficha/${idcuenta}/bloqueo`);
}

/** Libera la ficha aunque la pestana se este cerrando (keepalive). */
export function liberarBloqueoFichaAlSalir(idcuenta: string) {
  fetch(`${API_BASE}/ficha/${idcuenta}/bloqueo`, {
    method: 'DELETE',
    credentials: 'include',
    keepalive: true,
  }).catch(() => undefined);
}

export async function getFichasAbiertas() {
  return apiFetch<FichaAbierta[]>('/fichas-abiertas');
}

// ---------- Gestiones ----------

export type TipoRegistroGestion = 'gestion' | 'pago' | 'reprogramacion' | 'cambio_estado' | 'acuerdo';

export interface Gestion {
  idgestion: string;
  fechagestion: string;
  idcuenta: string;
  idproducto: string;
  identificacion: string;
  cuenta: string | null;
  idtipificacion: string;
  idtipotipificacion: string;
  codtipotipificacion: string;
  idcanalcomunicacion: string;
  peso: number;
  telefono: string | null;
  origen_contacto: 'Asignacion' | 'Search' | 'SBI' | null;
  observacion: string | null;
  destacado: boolean;
  idvinculo: string | null;
  idrazonnopago: string | null;
  idacuerdo: string | null;
  idusuario: string;
  tipo_registro: TipoRegistroGestion;
  nombrecompleto: string | null;
  producto: string;
  /** Base de la cuenta gestionada. */
  base: string | null;
  tipificacion: string | null;
  tipo_contacto: string;
  canal: string;
  vinculo: string | null;
  razon_nopago: string | null;
  agente: string;
  monto_acuerdo: string | null;
  cuotas: number | null;
}

export interface FiltrosGestiones {
  idproducto?: string[];
  identificacion?: string;
  cuenta?: string;
  nombre?: string;
  telefono?: string;
  idtipificacion?: string;
  codtipo?: string;
  idusuario?: string;
  desde?: string;
  hasta?: string;
  destacado?: boolean;
  limit?: number;
  cursor?: string | null;
}

export async function getGestiones(filtros: FiltrosGestiones) {
  return apiFetch<Pagina<Gestion>>(`/gestiones${qs(filtros as Record<string, ValorFiltro>)}`);
}

export async function getGestionesPorCuenta(
  idcuenta: string,
  filtros: { destacado?: boolean; origen?: string; limit?: number; cursor?: string | null } = {}
) {
  return apiFetch<Pagina<Gestion>>(
    `/gestiones/cuenta/${idcuenta}${qs(filtros as Record<string, ValorFiltro>)}`
  );
}

/** Foto de la cuenta tomada al gestionar (trazabilidad de lo negociado). */
export interface FotoGestion {
  capturado_en: string;
  cuenta: {
    idcuenta: string;
    cuenta: string;
    identificacion: string;
    nombrecompleto: string | null;
    producto: string | null;
    subproducto: string | null;
    moneda: string | null;
    deudatotal: string | number | null;
    interes: string | number | null;
    cancelaciondeuda: string | number | null;
    diasmora: number | null;
    fechacastigo: string | null;
    fecha_ultimo_pago: string | null;
    monto_ultimo_pago: string | number | null;
  };
  campanas: {
    porcentaje: string | number | null;
    montocampana: string | number | null;
    detalle: string | null;
    fecha_inicio: string | null;
    fecha_fin: string | null;
  }[];
  acuerdo_vigente: {
    idacuerdo: string;
    tipo: string;
    estado: string;
    montonegociado: string | number;
    cantidadcuotas: number;
  } | null;
}

export interface DetalleGestion {
  gestion: Gestion & { snapshot: FotoGestion | null };
  actual: CuentaGestion;
}

export async function getDetalleGestion(idgestion: string) {
  return apiFetch<DetalleGestion>(`/gestiones/detalle/${idgestion}`);
}

export interface NuevaGestion {
  idcuenta: string;
  idtipificacion: string;
  telefono: string;
  observacion: string;
  idtelefono?: string | null;
  origen_contacto?: 'Asignacion' | 'Search' | 'SBI' | null;
  idvinculo?: string | null;
  idrazonnopago?: string | null;
  idllamada?: string | null;
  /** Agendamiento pendiente que esta gestion atiende. */
  idagenda?: string | null;
  /** Agendamiento futuro que se crea junto con la gestion. */
  agenda?: { fechaagenda: string; horaagenda: string; motivo: MotivoAgenda; observacion?: string } | null;
}

/**
 * Registra una gestion. El servidor valida telefono (9 digitos), comentario,
 * razon de no pago y relacionado segun la tipificacion, y guarda la foto de
 * la cuenta para trazabilidad.
 */
export async function createGestion(data: NuevaGestion) {
  return apiPost<Gestion & { agenda: Agendamiento | null }>('/gestiones', data);
}

export interface TelefonoResumen {
  telefono: string;
  origen_contacto: string | null;
  cd: number;
  ci: number;
  noc: number;
  inv: number;
  total: number;
  fecha_ultima_gestion: string | null;
  codtipo_ultima: string | null;
  fecha_mejor_gestion: string | null;
  codtipo_mejor: string | null;
}

export interface TelefonoSinGestion {
  telefono: string;
  origen: string;
  fecha_carga: string;
}

export async function getTelefonosDeCuenta(idcuenta: string, origen?: string) {
  return apiFetch<{ gestionados: TelefonoResumen[]; sinGestion: TelefonoSinGestion[] }>(
    `/gestiones/telefonos/${idcuenta}${qs({ origen })}`
  );
}

// ---------- Acuerdos ----------

export type EstadoAcuerdo =
  | 'Creado'
  | 'Aprobado'
  | 'Aprobado por Excepcion'
  | 'Aprobado Interno'
  | 'No Aprobado'
  | 'Cumplido'
  | 'Incumplido'
  | 'Cancelado'
  | 'Eliminado';

/** Estados en que un acuerdo sigue vigente (admite pagos y cambios). */
export const ESTADOS_VIGENTES: EstadoAcuerdo[] = [
  'Creado', 'Aprobado', 'Aprobado por Excepcion', 'Aprobado Interno',
];

export interface Acuerdo {
  idacuerdo: string;
  idcuenta: string;
  tipo: 'pre-acuerdo' | 'acuerdo';
  idproducto: string;
  identificacion: string;
  cuenta: string;
  nombrecompleto: string | null;
  telefono: string | null;
  moneda: string | null;
  deudatotal: string | null;
  idtipificacion: string;
  montonegociado: string;
  cantidadcuotas: number;
  fechacompromiso: string | null;
  estadoacuerdo: EstadoAcuerdo;
  estado_vigente_previo?: EstadoAcuerdo | null;
  comentario: string | null;
  idusuario: string;
  fechacreacion: string;
  estado: string;
  producto: string;
  tipificacion: string | null;
  tipo_contacto: string;
  codtipotipificacion?: string;
  agente: string;
  monto_pagado?: string;
  cuotas_pagadas?: number;
  proxima_cuota?: string | null;
}

export type EstadoCuota =
  | 'Pendiente'
  | 'Parcial'
  | 'Pagado'
  | 'Vencida'
  | 'Reprogramada'
  | 'Anulada';

export interface DetallePago {
  nro: number;
  fechapago: string;
  monto: string;
  codigooperacion: string | null;
  comentario: string | null;
  usuario: string | null;
  fechacreacion: string;
}

export interface AcuerdoCuota {
  idcuota: string;
  nrocuota: string;
  orden: number;
  suborden: number;
  montocuota: string;
  fechacompromiso: string;
  montopagado: string;
  saldo: string;
  estadocuota: EstadoCuota;
  numeroreprogramacion: number;
  idcuotaorigen: string | null;
  pagos: DetallePago[];
}

export interface AcuerdoAdjunto {
  idadjunto: string;
  tipodocumento: TipoDocumentoAdjunto;
  nombrearchivo: string;
  tipomime: string | null;
  tamanobytes: number | null;
  fechacreacion: string;
}

export interface AcuerdoHistorial {
  estadoanterior: string | null;
  estadonuevo: string;
  comentario: string | null;
  fechacreacion: string;
  usuario: string;
}

export interface EstadoSiguiente {
  estado: EstadoAcuerdo;
  requiere_adjunto: boolean;
  convierte_acuerdo: boolean;
}

export interface AcuerdoDetalle {
  acuerdo: Acuerdo;
  cuotas: AcuerdoCuota[];
  adjuntos: AcuerdoAdjunto[];
  historial: AcuerdoHistorial[];
  reglas: {
    max_cuotas_reprogramacion: number;
    max_reprogramaciones: number;
    permite_adjunto: boolean;
    todas_pagadas: boolean;
    vigente: boolean;
  };
  permisos: {
    registrar_pago: boolean;
    reprogramar: boolean;
    editar_cuotas: boolean;
    cambiar_estado: boolean;
    reactivar: boolean;
  };
  estadosSiguientes: EstadoSiguiente[];
}

export interface FiltrosAcuerdos {
  idproducto?: string[];
  identificacion?: string;
  cuenta?: string;
  nombre?: string;
  telefono?: string;
  estadoacuerdo?: string;
  idusuario?: string;
  desde?: string;
  hasta?: string;
  limit?: number;
  cursor?: string | null;
}

export async function getAcuerdos(filtros: FiltrosAcuerdos) {
  return apiFetch<Pagina<Acuerdo>>(`/acuerdos${qs(filtros as Record<string, ValorFiltro>)}`);
}

export async function getPreAcuerdos(filtros: FiltrosAcuerdos) {
  return apiFetch<Pagina<Acuerdo>>(`/preacuerdos${qs(filtros as Record<string, ValorFiltro>)}`);
}

export async function getAcuerdo(idacuerdo: string) {
  return apiFetch<AcuerdoDetalle>(`/acuerdos/${idacuerdo}`);
}

export type TipoDocumentoAdjunto = 'Correo' | 'Documento' | 'Chat-WhatsApp';

/** Archivo listo para enviar al API (contenido en base64). */
export interface AdjuntoNuevo {
  tipodocumento: TipoDocumentoAdjunto;
  nombrearchivo: string;
  tipomime: string;
  contenido: string;
}

/** Lee un File del navegador como AdjuntoNuevo. */
export function leerAdjunto(archivo: File, tipodocumento: TipoDocumentoAdjunto): Promise<AdjuntoNuevo> {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () =>
      resolve({
        tipodocumento,
        nombrearchivo: archivo.name,
        tipomime: archivo.type || 'application/octet-stream',
        contenido: String(lector.result).replace(/^data:[^,]*,/, ''),
      });
    lector.onerror = () => reject(lector.error ?? new Error('No se pudo leer el archivo'));
    lector.readAsDataURL(archivo);
  });
}

export function urlAdjunto(idadjunto: string) {
  return `${API_BASE}/acuerdos/adjuntos/${idadjunto}`;
}

export async function subirAdjuntosAcuerdo(idacuerdo: string, adjuntos: AdjuntoNuevo[]) {
  return apiPost<AcuerdoAdjunto[]>(`/acuerdos/${idacuerdo}/adjuntos`, { adjuntos });
}

export interface NuevoAcuerdo {
  idcuenta: string;
  idtipificacion: string;
  telefono: string;
  montonegociado: number;
  comentario: string;
  cuotas: { montocuota: number; fechacompromiso: string }[];
  fechacompromiso?: string | null;
  adjuntos?: AdjuntoNuevo[];
}

/**
 * Crea el acuerdo (siempre como pre-acuerdo en estado Creado) con sus cuotas.
 * El servidor numera las cuotas (promesa 1..N, convenio CI, 1.., CB), valida
 * que sumen el monto negociado y que la cuenta no tenga otro acuerdo vigente.
 */
export async function createAcuerdo(data: NuevoAcuerdo) {
  return apiPost<Acuerdo>('/acuerdos', data);
}

/** Cambia el estado. El comentario es obligatorio; algunos estados piden adjunto. */
export async function updateEstadoAcuerdo(
  idacuerdo: string,
  estadoacuerdo: EstadoAcuerdo,
  comentario: string,
  adjuntos?: AdjuntoNuevo[]
) {
  return apiPut<Acuerdo>(`/acuerdos/${idacuerdo}/estado`, { estadoacuerdo, comentario, adjuntos });
}

/** Devuelve un acuerdo cerrado a su ultimo estado vigente. */
export async function reactivarAcuerdo(idacuerdo: string, comentario: string) {
  return apiPost<Acuerdo>(`/acuerdos/${idacuerdo}/reactivar`, { comentario });
}

/** Edita montos y fechas de las cuotas de un pre-acuerdo. */
export async function editarCuotasPreAcuerdo(
  idacuerdo: string,
  cuotas: { idcuota: string; montocuota: number; fechacompromiso: string }[],
  comentario: string
) {
  return apiPut<{ success: boolean }>(`/acuerdos/${idacuerdo}/cuotas`, { cuotas, comentario });
}

// ---------- Cuotas ----------

export interface Cuota extends Omit<AcuerdoCuota, 'pagos' | 'idcuotaorigen'> {
  idacuerdo: string;
  idcuenta: string;
  idproducto: string;
  identificacion: string;
  cuenta: string;
  nombrecompleto: string | null;
  moneda: string | null;
  deudatotal: string | null;
  montonegociado: string;
  cantidadcuotas: number;
  fechacreacion: string;
  tipo: 'pre-acuerdo' | 'acuerdo';
  estadoacuerdo: EstadoAcuerdo;
  producto: string;
  tipificacion: string | null;
  tipo_contacto: string;
  agente: string;
  telefono: string | null;
}

export interface FiltrosCuotas {
  idproducto?: string[];
  identificacion?: string;
  cuenta?: string;
  nombre?: string;
  estadocuota?: string;
  idacuerdo?: string;
  tipo?: 'pre-acuerdo' | 'acuerdo';
  desde?: string;
  hasta?: string;
  creado_desde?: string;
  creado_hasta?: string;
  limit?: number;
  cursor?: string | null;
}

export async function getCuotas(filtros: FiltrosCuotas) {
  return apiFetch<Pagina<Cuota>>(`/cuotas${qs(filtros as Record<string, ValorFiltro>)}`);
}

/**
 * Registra un pago. Las cuotas se pagan en orden, sin exceder el saldo, con
 * fecha no futura y comentario obligatorio. Solo en acuerdos (no pre-acuerdos).
 */
export async function registrarPagoCuota(
  idcuota: string,
  data: { monto: number; fechapago: string; comentario: string; codigooperacion?: string }
) {
  return apiPost<{ idcuotapago: string; nro: number; monto: string; fechapago: string; todas_pagadas: boolean }>(
    `/cuotas/${idcuota}/pagos`,
    data
  );
}

/**
 * Parte una cuota sin pagos en varias (hasta max_cuotas_reprogramacion del
 * producto) que sumen su monto, con fechas desde hoy y no posteriores a la
 * siguiente cuota. Maximo dos reprogramaciones por cuota.
 */
export async function reprogramarCuota(
  idcuota: string,
  partes: { montocuota: number; fechacompromiso: string }[],
  comentario: string
) {
  return apiPost<AcuerdoCuota[]>(`/cuotas/${idcuota}/reprogramar`, { partes, comentario });
}

// ---------- Agenda ----------

export type MotivoAgenda = 'seguimiento' | 'recordatorio_pago' | 'negociacion';
export type EstadoAgenda = 'pendiente' | 'completado' | 'cancelado';

export interface Agendamiento {
  idagenda: string;
  idcuenta: string;
  identificacion: string;
  nombrecompleto: string | null;
  idusuario: string;
  fechaagenda: string;
  horaagenda: string;
  motivo: MotivoAgenda;
  observacion: string | null;
  estadoagenda: EstadoAgenda;
  fechacreacion: string;
  asesor: string;
  cuenta: string;
  producto: string | null;
}

export interface FiltrosAgenda {
  desde?: string;
  hasta?: string;
  estadoagenda?: EstadoAgenda;
  motivo?: MotivoAgenda;
  idcuenta?: string;
  identificacion?: string;
  idusuario?: string;
  limit?: number;
  cursor?: string | null;
}

export async function getAgenda(filtros: FiltrosAgenda) {
  return apiFetch<Pagina<Agendamiento>>(`/agenda${qs(filtros as Record<string, ValorFiltro>)}`);
}

export async function createAgendamiento(data: {
  idcuenta: string;
  fechaagenda: string;
  horaagenda: string;
  motivo: MotivoAgenda;
  observacion?: string;
  idusuario?: string;
  idgestionorigen?: string;
}) {
  return apiPost<Agendamiento>('/agenda', data);
}

export async function updateAgendamiento(idagenda: string, data: Partial<Agendamiento>) {
  return apiPut<Agendamiento>(`/agenda/${idagenda}`, data);
}

// ---------- Cola de gestion ----------

export interface RegistroCola {
  idcola: string;
  idcuenta: string;
  prioridad: number;
  reservado_hasta: string;
  cuenta: {
    idcuenta: string;
    identificacion: string;
    cuenta: string;
    nombrecompleto: string | null;
    producto: string | null;
    moneda: string | null;
    deudatotal: string | null;
    diasmora: number | null;
  } | null;
}

/**
 * Entrega el siguiente registro a gestionar y lo reserva para este agente.
 * Devuelve null cuando la cola esta vacia (HTTP 204).
 */
export async function tomarSiguienteDeCola(idproducto?: string) {
  return apiPost<RegistroCola | undefined>('/cola/siguiente', { idproducto });
}

export async function liberarRegistroCola(idcola: string) {
  return apiPost<{ success: boolean }>(`/cola/${idcola}/liberar`, {});
}

export async function cargarCola(idproducto: string, prioridad?: number) {
  return apiPost<{ success: boolean; encoladas: number }>('/cola/cargar', { idproducto, prioridad });
}

// ---------- Asignacion de cartera ----------

export async function asignarCuentas(idcuentas: string[], idusuario: string, motivo?: string) {
  return apiPost<{ success: boolean; asignadas: number }>('/asignaciones', {
    idcuentas,
    idusuario,
    motivo,
  });
}

// ---------- Dashboard ----------

export interface ResumenDashboard {
  periodo: { desde: string; hasta: string };
  totales: {
    gestiones: number;
    contactos_directos: number;
    contactos_indirectos: number;
    no_contactos: number;
    promesas: number;
    acuerdos: number;
    monto_prometido: string;
  };
  porAgente: {
    idusuario: string;
    agente: string;
    gestiones: number;
    contactos_directos: number;
    acuerdos: number;
  }[];
  cartera: {
    cuentas: number;
    clientes: number;
    deuda_total: string;
    monedas: string[];
    con_acuerdo: number;
    sin_gestionar: number;
  };
  /** Recuperado del mes en curso y del mismo tramo del mes anterior. */
  recupero: { mes_actual: number; mes_anterior: number };
}

export async function getResumenDashboard(filtros: {
  desde?: string;
  hasta?: string;
  idproducto?: string[];
} = {}) {
  return apiFetch<ResumenDashboard>(
    `/dashboard/resumen${qs(filtros as Record<string, ValorFiltro>)}`
  );
}

// ---------- Configuracion de acuerdos por tipificacion ----------

export interface TipificacionConfig {
  idtipificacion: string;
  maxcuotas: number;
  montomin_activo: boolean;
  montomin_comparador: string | null;
  montomin_campo: string | null;
  montomin_porcentaje: string | null;
  montomax_activo: boolean;
  montomax_comparador: string | null;
  montomax_campo: string | null;
  montomax_porcentaje: string | null;
  permite_adjunto: boolean;
  adjunto_obligatorio: boolean;
}

export async function getTipificacionConfig(idtipificacion: string) {
  return apiFetch<TipificacionConfig | null>(`/tipificacion-config/${idtipificacion}`);
}

export async function saveTipificacionConfig(
  idtipificacion: string,
  data: Partial<Omit<TipificacionConfig, 'idtipificacion'>>
) {
  return apiPut<TipificacionConfig>(`/tipificacion-config/${idtipificacion}`, data);
}

export interface AcuerdoCiclo {
  idciclo: string;
  idtipificacion: string;
  estadoactual: string;
  estadosiguiente: string;
  tipousuario: string;
  estado: string;
  requiere_adjunto: boolean;
  convierte_acuerdo: boolean;
}

export async function getAcuerdoCiclos(idtipificacion: string) {
  return apiFetch<AcuerdoCiclo[]>(`/acuerdo-ciclo/${idtipificacion}`);
}

export async function saveAcuerdoCiclo(data: {
  idtipificacion: string;
  estadoactual: string;
  estadosiguiente: string;
  tipousuario: string;
  estado?: string;
  requiere_adjunto?: boolean;
  convierte_acuerdo?: boolean;
}) {
  return apiPost<AcuerdoCiclo>('/acuerdo-ciclo', data);
}

export async function deleteAcuerdoCiclo(idciclo: string) {
  return apiDelete<{ success: boolean }>(`/acuerdo-ciclo/${idciclo}`);
}

// ---------- Cargues ----------

/** Proyecta el cargue al modelo operativo (personas -> cuenta_gestion). */
export async function sincronizarCargue(idcargue: number) {
  return apiPost<{ success: boolean; tipo: string; afectadas: number }>(
    `/cargues/${idcargue}/sincronizar`,
    {}
  );
}
/** GET /api/cuentas: busqueda de la pantalla Clientes (una fila por cuenta). */
export async function buscarCuentas(filtros: FiltrosCuentas) {
  return getCuentas(filtros);
}

// ---------- Configuracion operativa del producto ----------

export interface ProductoConfigValores {
  tiempo_gestion_seg: number;
  alerta_seg: number;
  max_fichas_abiertas: number;
  max_cuotas_reprogramacion: number;
  meta_gestiones: number;
  meta_contactos: number;
  meta_compromisos: number;
  meta_monto_compromisos: number | string;
  meta_monto_pagos: number | string;
}

export interface ProductoConfigTipo {
  idtipotipificacion: string;
  codtipotipificacion: string;
  nombre: string;
  habilitado: boolean;
  mostrarficha: boolean;
}

export type PermisoProducto = 'editar_preacuerdo' | 'cambiar_estado_acuerdo' | 'reactivar_acuerdo';

export interface ProductoConfigPermiso {
  idpermiso?: number;
  permiso: PermisoProducto;
  tipousuario: string | null;
  idusuario: string | null;
  usuario?: string | null;
}

export interface ProductoConfig {
  config: ProductoConfigValores;
  tipos: ProductoConfigTipo[];
  permisos: ProductoConfigPermiso[];
}

export async function getProductoConfig(idproducto: string) {
  return apiFetch<ProductoConfig>(`/productos/${idproducto}/config`);
}

export async function saveProductoConfig(
  idproducto: string,
  data: {
    config?: Partial<ProductoConfigValores>;
    tipos?: Pick<ProductoConfigTipo, 'idtipotipificacion' | 'habilitado' | 'mostrarficha'>[];
    permisos?: Pick<ProductoConfigPermiso, 'permiso' | 'tipousuario' | 'idusuario'>[];
  }
) {
  return apiPut<{ success: boolean }>(`/productos/${idproducto}/config`, data);
}

// ---------- Indicadores (dashboard operativo) ----------

export interface IndicadoresFiltros {
  desde: string;
  hasta: string;
  idusuario?: string;
  idproducto?: string;
  idbase?: string;
}

export interface IndicadorComparativo {
  idusuario: string;
  agente: string;
  q_gest: number;
  q_cef: number;
  q_tre: number;
  q_noc: number;
  pct_cef: number;
  q_pdp: number;
  monto_pdp: number;
  q_pago: number;
  monto_pago: number;
}

export interface IndicadorMetas {
  gestiones: number;
  cef: number;
  compromisos: number;
  monto_compromisos: number;
  monto_pagos: number;
}

export interface Indicadores {
  periodo: { desde: string; hasta: string };
  kpis: {
    clientes_gestionados: number;
    gestiones: number;
    contacto_directo: number;
    cef: number;
    compromisos: number;
    monto_compromisos: number;
    pagos_confirmados: number;
    monto_pagos_confirmados: number;
    monto_recaudo: number;
  };
  contactabilidad: { cef: number; tre: number; noc: number; total: number };
  pdpPorDia: { dia: string; pagado: number; sin_pagar: number }[];
  rendimientoPorDia: { dia: string; gestiones: number; cef: number; compromisos: number }[];
  comparativo: IndicadorComparativo[];
  metas: { dias: number; agentes: number; meta: IndicadorMetas; real: IndicadorMetas };
}

export interface IndicadoresHora {
  dia: string;
  rendimiento: { hora: number; gestiones: number; cef: number; compromisos: number }[];
  pdp: { hora: number; pagado: number; sin_pagar: number }[];
}

export async function getIndicadores(filtros: IndicadoresFiltros) {
  return apiFetch<Indicadores>(`/indicadores${qs(filtros as unknown as Record<string, ValorFiltro>)}`);
}

export async function getIndicadoresHora(filtros: Omit<IndicadoresFiltros, 'desde' | 'hasta'> & { dia: string }) {
  return apiFetch<IndicadoresHora>(`/indicadores/hora${qs(filtros as unknown as Record<string, ValorFiltro>)}`);
}

// ---------- Resultados por base ----------

export interface ResultadoFila {
  grupo: string;
  cuentas?: number;
  clientes: number;
  deuda?: number;
  gestionadas: number;
  sin_gestion?: number;
  gestiones: number;
  contactadas: number;
  con_tercero: number;
  no_contactadas: number;
  con_acuerdo_vigente?: number;
  compromisos: number;
  monto_compromisos: number;
  monto_pagos: number;
  monto_recaudo?: number;
}

export interface Resultados {
  base: { idbase: string; nombre: string; idproducto: string; producto: string; fechacreacion: string; estado: string };
  agrupar: 'segmento' | 'agente';
  filas: ResultadoFila[];
  actualizado: string;
}

export async function getResultados(idbase: string, agrupar: 'segmento' | 'agente') {
  return apiFetch<Resultados>(`/resultados${qs({ idbase, agrupar })}`);
}

// ---------- Segmentos ----------

export interface Segmento {
  idsegmento: string;
  nombre: string;
  descripcion: string | null;
  estado: string;
  fechacreacion: string;
  idproducto: string | null;
  idbase: string | null;
  producto: string | null;
  base: string | null;
  usuarios: number;
  identificaciones: number;
}

/** Catalogo de segmentos; cada segmento pertenece a un producto y una base. */
export async function getSegmentos(todos = false, filtro: { idproducto?: string; idbase?: string } = {}) {
  const p = new URLSearchParams();
  if (todos) p.set('estado', 'todos');
  if (filtro.idproducto) p.set('idproducto', filtro.idproducto);
  if (filtro.idbase) p.set('idbase', filtro.idbase);
  const qs = p.toString();
  return apiFetch<Segmento[]>(`/segmentos${qs ? `?${qs}` : ''}`);
}

export async function createSegmento(data: { nombre: string; descripcion?: string; idproducto: string; idbase: string }) {
  return apiPost<Segmento>('/segmentos', data);
}

export async function updateSegmento(id: string, data: { nombre?: string; descripcion?: string; estado?: string }) {
  return apiPut<Segmento>(`/segmentos/${id}`, data);
}

export interface CarteraSegmentoResumen {
  base: { idbase: string; nombre: string; idproducto: string; identificaciones: number };
  segmentadas: number;
  porSegmento: { idsegmento: string; nombre: string; identificaciones: number }[];
  lotes: { lote: string; fecha: string; usuario: string; filas: number; vigentes: number }[];
}

export interface CarteraSegmentoFila {
  idcarterasegmento: string;
  identificacion: string;
  idsegmento: string;
  segmento: string;
  fechacreacion: string;
  usuario: string;
  nombrecompleto: string | null;
}

export interface CarteraSegmentoCarga {
  lote: string | null;
  cargadas: number;
  noEncontradas: number;
  ejemplosNoEncontradas: string[];
  segmentosCreados: string[];
  errores: string[];
}

export async function getCarteraSegmentoResumen(idbase: string) {
  return apiFetch<CarteraSegmentoResumen>(`/cartera-segmento/resumen${qs({ idbase })}`);
}

export async function getCarteraSegmento(filtros: { idbase: string; idsegmento?: string; identificacion?: string; limit?: number; cursor?: string | null }) {
  return apiFetch<Pagina<CarteraSegmentoFila>>(`/cartera-segmento${qs(filtros as Record<string, ValorFiltro>)}`);
}

export async function cargarCarteraSegmento(data: {
  idbase: string;
  crearSegmentos: boolean;
  filas: { identificacion: string; segmento: string }[];
}) {
  return apiPost<CarteraSegmentoCarga>('/cartera-segmento/cargar', data);
}

export async function revertirLoteSegmento(lote: string) {
  return apiDelete<{ success: boolean; revertidas: number }>(`/cartera-segmento/lote/${lote}`);
}

export async function quitarCarteraSegmento(id: string) {
  return apiDelete<{ success: boolean }>(`/cartera-segmento/${id}`);
}

/** Rol que desempena el usuario en el segmento asignado. */
export type RolSegmento = 'Asesor' | 'Apoyo' | 'Supervisor' | 'Jefatura';
/** Roles que puede tener en el segmento cada tipo de usuario. */
export const ROLES_SEGMENTO_POR_TIPO: Record<string, RolSegmento[]> = {
  Asesor: ['Asesor', 'Apoyo'],
  Supervisor: ['Supervisor', 'Jefatura'],
};

export interface UsuarioSegmento {
  idusuario: string;
  username: string;
  nombre_completo: string;
  tipo_usuario: string;
  estado: string;
  idsegmento: string | null;
  segmento: string | null;
  segmento_idbase: string | null;
  segmento_base: string | null;
  rolsegmento: RolSegmento | null;
  fechainicio: string | null;
  motivo: string | null;
  cambios: number;
}

export interface UsuarioSegmentoHistorial {
  idusuariosegmento: string;
  idsegmento: string;
  segmento: string;
  segmento_base: string | null;
  rolsegmento: RolSegmento;
  motivofin: 'cambio' | 'retirado' | 'base_inactiva' | null;
  estadobase: string | null;
  fechainicio: string;
  fechafin: string | null;
  vigente: boolean;
  motivo: string | null;
  asignadopor: string;
}

export async function getUsuariosSegmento() {
  return apiFetch<UsuarioSegmento[]>('/usuario-segmento');
}

export async function getHistorialSegmentoUsuario(idusuario: string) {
  return apiFetch<UsuarioSegmentoHistorial[]>(`/usuario-segmento/${idusuario}/historial`);
}

export async function asignarSegmentoUsuario(idusuario: string, data: { idsegmento: string | null; rolsegmento: RolSegmento | null; motivo: string }) {
  return apiPut<{ success: boolean }>(`/usuario-segmento/${idusuario}`, data);
}

// ---------- Tareas ----------

export interface Tarea {
  idtarea: string;
  idproducto: string;
  producto: string;
  idbase: string;
  base: string;
  nombre: string;
  descripcion: string | null;
  fechainicio: string;
  fechafin: string;
  estado: string;
  fechacreacion: string;
  creadopor: string;
  situacion: 'Programada' | 'En curso' | 'Finalizada' | 'Anulada';
  identificaciones: number;
  gestionadas: number;
  usuarios: { id: string; nombre: string }[];
}

export interface TareaDetalleFila {
  identificacion: string;
  idcuenta: string | null;
  nombrecompleto: string | null;
  cuentas: number | null;
  deudatotal: string | null;
  ultima_gestion: string | null;
  ultima_tipificacion: string | null;
  gestionado_por: string | null;
  gestiones: number;
}

export interface TareaGestion {
  idgestion: string;
  fechagestion: string;
  cuenta: string | null;
  telefono: string | null;
  codtipotipificacion: string | null;
  observacion: string | null;
  tipo_registro: string;
  tipificacion: string;
  tipo_contacto: string;
  canal: string;
  razon_nopago: string | null;
  agente: string;
  monto_acuerdo: string | null;
  cuotas: number | null;
}

/** Gestiones de una identificacion dentro de la ventana de la tarea. */
export async function getGestionesTarea(idtarea: string, identificacion: string) {
  return apiFetch<TareaGestion[]>(`/tareas/${idtarea}/gestiones/${encodeURIComponent(identificacion)}`);
}

/** Indicadores de gestion de una tarea (totales y por usuario). */
export interface TareaIndicadoresFila {
  gestiones: number;
  clientes: number;
  cd: number;
  ci: number;
  nc: number;
  promesas: number;
  monto_promesas: number;
  convenios: number;
  monto_convenios: number;
  /** Preacuerdos (PA) y pagos (PG): con CD, CI, NC, PP y CV suman las gestiones. */
  pa: number;
  pg: number;
  cef: number;
}

export interface TareaIndicadoresUsuario extends TareaIndicadoresFila {
  idusuario: string;
  nombre: string;
  tipo_usuario: string | null;
  asignado: boolean;
  ultima_gestion: string | null;
}

export interface TareaIndicadores {
  tarea: Tarea;
  total: TareaIndicadoresFila & { identificaciones: number };
  usuarios: TareaIndicadoresUsuario[];
}

export async function getIndicadoresTarea(idtarea: string) {
  return apiFetch<TareaIndicadores>(`/tareas/${idtarea}/indicadores`);
}

export interface TareaCarga {
  agregadas: number;
  repetidas?: number;
  noEncontradas: number;
  ejemplosNoEncontradas: string[];
}

export async function getTareas(filtros: { idproducto?: string; idbase?: string; anuladas?: boolean } = {}) {
  return apiFetch<Tarea[]>(
    `/tareas${qs({ idproducto: filtros.idproducto, idbase: filtros.idbase, anuladas: filtros.anuladas ? '1' : undefined })}`
  );
}

/** Tareas activas asignadas al usuario (modulo Tareas, ejecucion). */
export async function getMisTareas() {
  return apiFetch<(Tarea & { mis_gestionadas: number })[]>('/tareas?mias=1');
}

/** Avance de una tarea para quien la gestiona. */
export interface TareaProgreso {
  idtarea: string;
  nombre: string;
  fechainicio: string;
  fechafin: string;
  total: number;
  gestionadas: number;
  /** Clientes que otros usuarios de la tarea tienen abiertos ahora. */
  en_gestion: number;
  pendientes: number;
  situacion?: string;
}

export type TareaSiguiente =
  | { fin: false; identificacion: string; idcuenta: string; nombrecompleto: string | null; progreso: TareaProgreso }
  | { fin: true; motivo: MotivoFinTarea; mensaje: string; progreso?: TareaProgreso };

/** Por que /siguiente no entrega cliente. */
export type MotivoFinTarea = 'tiempo_terminado' | 'anulada' | 'no_inicia' | 'sin_pendientes' | 'en_gestion_por_otros';

/**
 * Pide el siguiente cliente pendiente de la tarea y abre su Ficha a nombre del
 * usuario. `actual` es la cuenta recien gestionada, cuya Ficha se libera.
 */
export async function siguienteClienteTarea(idtarea: string, actual?: string | null) {
  return apiPost<TareaSiguiente>(`/tareas/${idtarea}/siguiente`, { actual: actual ?? null });
}

/** Texto para el usuario cuando la tarea ya no entrega clientes. */
export function mensajeFinTarea(r: { motivo: MotivoFinTarea; mensaje: string }) {
  switch (r.motivo) {
    case 'tiempo_terminado': return 'La tarea fue deshabilitada porque su tiempo asignado terminó.';
    case 'anulada': return 'La tarea fue anulada.';
    case 'no_inicia': return 'La tarea aún no inicia.';
    case 'sin_pendientes': return 'La tarea no tiene clientes pendientes.';
    default: return r.mensaje.endsWith('.') ? r.mensaje : `${r.mensaje}.`;
  }
}

export async function getProgresoTarea(idtarea: string) {
  return apiFetch<TareaProgreso>(`/tareas/${idtarea}/progreso`);
}

export async function getTarea(idtarea: string) {
  return apiFetch<{ tarea: Tarea; detalle: TareaDetalleFila[] }>(`/tareas/${idtarea}`);
}

export async function createTarea(data: {
  idproducto: string;
  idbase: string;
  nombre: string;
  descripcion?: string;
  fechainicio: string;
  fechafin: string;
  usuarios: string[];
  identificaciones: string[];
}) {
  return apiPost<TareaCarga & { idtarea: string }>('/tareas', data);
}

export async function updateTarea(
  idtarea: string,
  data: { nombre?: string; descripcion?: string; fechainicio?: string; fechafin?: string; usuarios?: string[]; estado?: string }
) {
  return apiPut<{ success: boolean }>(`/tareas/${idtarea}`, data);
}

export async function agregarIdentificacionesTarea(idtarea: string, identificaciones: string[]) {
  return apiPost<TareaCarga>(`/tareas/${idtarea}/identificaciones`, { identificaciones });
}

export async function quitarIdentificacionTarea(idtarea: string, identificacion: string) {
  return apiDelete<{ success: boolean }>(`/tareas/${idtarea}/identificaciones/${encodeURIComponent(identificacion)}`);
}

// =====================================================
// REPORTES PERSONALIZADOS
// =====================================================

export type TipoParametroReporte =
  | 'texto' | 'identificacion' | 'numero' | 'fecha' | 'rango_fecha' | 'producto' | 'usuario' | 'lista';

export interface OpcionReporte {
  valor: string;
  etiqueta: string;
}

export interface ParametroReporte {
  nombre: string;
  etiqueta: string;
  tipo: TipoParametroReporte;
  obligatorio: boolean;
  opciones: OpcionReporte[] | null;
  valor_defecto: string | null;
  orden?: number;
}

export interface ReporteResumen {
  idreporte: string;
  nombre: string;
  descripcion: string | null;
  tipo_origen: 'consulta' | 'funcion';
  version: number;
  limite_filas: number;
  predeterminado: boolean;
  solo_admin: boolean;
  estado: 'activo' | 'inactivo';
  fechacreacion: string;
  fechamodificacion: string | null;
  creado_por: string | null;
  usuarios: number;
  ultima_ejecucion: string | null;
}

export interface ReporteDetalle {
  idreporte: string;
  nombre: string;
  descripcion: string | null;
  tipo_origen: 'consulta' | 'funcion';
  version: number;
  limite_filas: number;
  predeterminado: boolean;
  solo_admin: boolean;
  estado: 'activo' | 'inactivo';
  parametros: ParametroReporte[];
  opciones: { productos?: OpcionReporte[]; usuarios?: OpcionReporte[] };
  /** Solo para administradores. */
  sentencia?: string;
  motivo?: string;
  usuarios?: string[];
}

export interface VersionReporte {
  version: number;
  tipo_origen: 'consulta' | 'funcion';
  sentencia: string;
  parametros: ParametroReporte[];
  motivo: string;
  fechacreacion: string;
  usuario: string;
}

export interface ResultadoReporte {
  columnas: string[];
  filas: (string | null)[][];
  truncado: boolean;
  duracion_ms: number;
  limite: number;
}

export type ValorParametro = string | { desde?: string; hasta?: string };
export type ValoresReporte = Record<string, ValorParametro>;

export interface DefinicionReporte {
  nombre: string;
  descripcion: string;
  tipo_origen: 'consulta' | 'funcion';
  sentencia: string;
  limite_filas: number;
  parametros: ParametroReporte[];
  usuarios: string[];
  motivo?: string;
  motivo_cambio?: string;
}

export async function getReportes() {
  return apiFetch<ReporteResumen[]>('/reportes');
}

export async function getReporte(id: string) {
  return apiFetch<ReporteDetalle>(`/reportes/${id}`);
}

export async function getVersionesReporte(id: string) {
  return apiFetch<VersionReporte[]>(`/reportes/${id}/versiones`);
}

export async function createReporte(data: DefinicionReporte) {
  return apiPost<{ idreporte: string }>('/reportes', data);
}

export async function updateReporte(id: string, data: DefinicionReporte) {
  return apiPut<{ success: boolean; version: number; nuevaVersion: boolean }>(`/reportes/${id}`, data);
}

export async function setEstadoReporte(id: string, estado: 'activo' | 'inactivo') {
  return apiPut<{ success: boolean }>(`/reportes/${id}/estado`, { estado });
}

export async function probarReporte(data: Omit<DefinicionReporte, 'usuarios'> & { idreporte?: string; valores: ValoresReporte }) {
  return apiPost<ResultadoReporte>('/reportes/probar', data);
}

export async function vistaPreviaReporte(id: string, valores: ValoresReporte) {
  return apiPost<ResultadoReporte>(`/reportes/${id}/vista-previa`, { valores });
}

/** Genera el CSV en el servidor y lo descarga. Devuelve cuantas filas trajo. */
export async function exportarReporte(id: string, valores: ValoresReporte) {
  const res = await fetch(`${API_BASE}/reportes/${id}/exportar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ valores }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiError(res.status, err.error || `API error: ${res.status}`, err.detalle);
  }
  const blob = await res.blob();
  const archivo = res.headers.get('X-Reporte-Archivo') || 'reporte.csv';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = archivo;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return {
    archivo,
    registros: Number(res.headers.get('X-Reporte-Registros') ?? 0),
    truncado: res.headers.get('X-Reporte-Truncado') === '1',
  };
}
