# Especificacion funcional - CRM de Cobranza

Reglas de negocio que el sistema hace cumplir y donde viven en el codigo.
Lo que esta aqui manda sobre el frontend: el API rechaza lo que las reglas
no permiten aunque la pantalla lo deje intentar.

## Configuracion operativa por producto

Tabla `producto_config` (una fila por producto, se crea con el producto).
Pantalla: Configuracion > Producto. API: `GET/PUT /api/productos/:id/config`.

| Parametro | Defecto | Uso |
|---|---|---|
| `tiempo_gestion_seg` | 180 | Cronometro de la Ficha (verde) |
| `alerta_seg` | 60 | Segundos finales en amarillo; al agotarse pasa a rojo y cuenta hacia arriba |
| `max_fichas_abiertas` | 1 | Fichas que un usuario puede tener abiertas a la vez |
| `max_cuotas_reprogramacion` | 2 | En cuantas cuotas se puede partir una cuota al reprogramar |
| `meta_*` | - | Metas diarias del agente para Indicadores (radar de avance) |

Tambien por producto:

- Tipos de tipificacion habilitados y si se muestran en la Ficha (`producto_tipificacion.mostrarficha`).
- Permisos finos (`producto_permiso`), por perfil o por usuario:
  `editar_preacuerdo`, `cambiar_estado_acuerdo`, `reactivar_acuerdo`.
  El Administrador siempre los tiene.

## Tipificaciones

- Una tipificacion pertenece a un producto (`tipificacion.idproducto`) o es global (NULL).
- Codigos de tipo: `CD` contacto directo, `CI` contacto indirecto, `NOC` no contacto,
  `PP` promesa de pago, `CV` convenio, `PA` pre-acuerdo, `PAG` pago.
- Razon de no pago: obligatoria si la tipificacion tiene razones configuradas; solo
  se acepta una de las configuradas.
- Relacionado (vinculo): obligatorio en `CI` cuando la tipificacion lo muestra; solo
  uno de los configurados.
- `tipificacion_config`: cuotas maximas, monto minimo y maximo, y si admite o exige adjuntos.

## Clientes

- Busqueda por identificacion, cuenta, nombre o telefono; al menos un filtro.
- Solo cuentas de cargues activos.
- Abrir una ficha la bloquea para el usuario (`POST /ficha/:id/bloqueo`). Si supera
  `max_fichas_abiertas` responde 409 con `detalle.motivo = 'limite_fichas'` y la lista
  de fichas abiertas para que el usuario libere una.

## Ficha de Gestion

- `GET /api/ficha/:idcuenta` devuelve todo lo que la Ficha pinta: datos personales
  agrupados por segmento (Contacto, Ubicacion, Representante, Laboral), columnas de
  Cuentas y Campana segun la homologacion, acuerdos vigentes, pagos (cargues activos),
  cancelaciones, retiros e historial de acuerdos.
- Un Cobrador solo abre cuentas de su cartera.
- Gestion (`POST /api/gestiones`): telefono de 9 digitos, comentario obligatorio,
  tipificacion del producto de la cuenta. Puede crear un agendamiento en la misma
  transaccion. Guarda una foto (`gestion.snapshot`) de la cuenta, campanas y acuerdo
  vigente: el detalle de la gestion muestra lo negociado, no los datos de hoy.

## Acuerdos

- Estados vigentes: Creado, Aprobado, Aprobado por Excepcion, Aprobado Interno.
  No vigentes: No Aprobado, Cumplido, Incumplido, Cancelado, Eliminado.
- Una cuenta tiene como maximo un acuerdo vigente (indice `uq_acuerdo_vigente_por_cuenta`).
- Todo acuerdo nace como pre-acuerdo en estado Creado. Pasar a un estado que
  convierte (`acuerdo_ciclo.convierte_acuerdo`, por defecto los Aprobado) lo vuelve acuerdo.
- Cuotas: Promesa 1..N; Convenio CI, 1.., CB. La suma debe igualar el monto negociado.
  Comentario obligatorio.
- Cambiar estado exige comentario y permiso `cambiar_estado_acuerdo`. Las transiciones
  salen de `acuerdo_ciclo` por perfil; algunas exigen adjunto (`requiere_adjunto`).
  Cumplido y Cancelado solo cuando todas las cuotas estan pagadas.
- Pre-acuerdo: se editan montos y fechas de cuotas sin pagos (permiso `editar_preacuerdo`).
  No admite pagos ni reprogramaciones.
- Pagos (solo acuerdos vigentes): en orden, sin exceder el saldo, fecha no futura,
  codigo de operacion opcional, comentario obligatorio. Queda el usuario que lo registro.
- Reprogramacion (solo acuerdos vigentes): la cuota sin pagos se parte en hasta
  `max_cuotas_reprogramacion` cuotas que suman su monto, con fechas desde hoy y no
  posteriores a la siguiente cuota. Maximo dos reprogramaciones por cuota.
- Pagos, reprogramaciones y cambios de estado se registran como gestion
  (`gestion.tipo_registro`) y no inflan los indicadores de contacto.
- Reactivacion (Historial de Acuerdos): permiso `reactivar_acuerdo`; vuelve al ultimo
  estado vigente (`estado_vigente_previo`) si la cuenta no tiene otro acuerdo vigente.

## Retiros

Un retiro saca de gestion una cuenta, un telefono o un correo del deudor
(`retiro.valor` es texto).

## Segmentos y tareas

- Segmentacion de cartera: una etiqueta (`segmento`) por identificacion dentro de una
  base (`cartera_segmento`), cargada por archivo.
- Segmento por usuario: un segmento vigente por usuario, con historial (`usuario_segmento`).
- Tareas: producto, base, usuarios asignados, ventana de inicio y fin, e identificaciones
  a gestionar (`tarea`, `tarea_usuario`, `tarea_detalle`).

## Indicadores

Se alimentan de `metrica_agente_dia` (triggers sobre gestion, acuerdo y cuota_pago).
CEF (contacto efectivo) = CD + PP + CV + PA.
