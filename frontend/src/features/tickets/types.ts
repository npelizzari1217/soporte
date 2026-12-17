/**
 * Tipos del dominio Tickets — espejo de los DTOs reales del backend
 * (`backend/src/tickets/interface/dtos/ticket.dto.ts` y `catalogo.dto.ts`,
 * `backend/src/auth/interface/dtos/usuario-tenant.dto.ts`).
 *
 * Prohibido `any` (regla base). Estos tipos son la única fuente de verdad
 * de forma en el front — los hooks (`features/tickets/hooks`) los usan como
 * genérico de `apiFetch<T>()`.
 */

import type { Modulo } from "@/shared/auth/modulo-access";
import type { ModalidadTicket } from "./modalidad";

export type TicketEstadoCodigo = "NUEVO" | "ASIGNADO" | "EN_PROCESO" | "ESPERANDO_CLIENTE" | "RESUELTO" | "CERRADO" | "CANCELADO";

/** Estado SLA derivado por el backend (ADR-8 de sla-primera-respuesta-y-pausa). */
export type EstadoSla = "SIN_SLA" | "AL_DIA" | "EN_PAUSA" | "VENCIDO";
export type EstadoPrimeraRespuesta = "SIN_META" | "PENDIENTE" | "CUMPLIDA" | "VENCIDA";

export interface Ticket {
  id: string;
  numero: string;
  titulo: string;
  descripcion: string | null;
  tipoId: string;
  estadoId: string;
  prioridadId: string;
  cicloId: string | null;
  ticketReferenciaId: string | null;
  /** `null` si el ticket lo abrió un solicitante externo (formulario público). */
  solicitanteId: string | null;
  /** Id del solicitante externo (formulario público); `null` si lo abrió un usuario registrado. */
  solicitanteExternoId: string | null;
  solicitanteEsExterno: boolean;
  asignadoId: string | null;
  /** Resuelto batch cross-DB por el backend (sdd/beta-frontend/backend-gaps item 2). `null` = no resuelto (usuario removido del tenant). */
  solicitanteNombre: string | null;
  solicitanteApellido: string | null;
  /** `null` si `asignadoId` es `null`, o si el usuario no se pudo resolver. */
  asignadoNombre: string | null;
  asignadoApellido: string | null;
  /** Solo en el detalle: teléfono del solicitante externo (`null` si no cargó). Ausente en el listado. */
  solicitanteTelefono?: string | null;
  /**
   * Solo en el detalle (`GET /tickets/:id`): `true` si una compra activa vinculada frena las tareas
   * (odd/ticket-unificado, S5). Llega a todo el que ve el ticket, sin `COMPRAS:LECTURA`, y no dice
   * qué compra lo bloquea (L19). Ausente en el listado.
   */
  bloqueada?: boolean;
  /** Modalidad de ejecución (odd/edilicia-obra-externa, S1). */
  modalidad: ModalidadTicket;
  /**
   * Solo en el detalle: `true` si la modalidad se puede cambiar hoy (sin tareas activas ni compras
   * vinculadas). Lo decide el backend porque la pantalla no siempre ve las compras.
   */
  modalidadEditable?: boolean;
  /** Calculado por el módulo SLA (Fase 4). `null` = sin SLA aplicable/calculado aún. */
  slaVenceAt: string | null;
  /** Desnormalizado: deduplicador del mail del barrido. Lo que se muestra es `sla`. */
  vencido: boolean;
  /** Estado SLA derivado por el backend (sla-primera-respuesta-y-pausa, ADR-8). */
  sla: { estado: EstadoSla; venceAt: string | null };
  /** `SIN_META` = sin badge (preventivo o prioridad sin meta). */
  primeraRespuesta: { estado: EstadoPrimeraRespuesta; venceAt: string | null; at: string | null };
  /**
   * Instante (no día) en que el ticket cerró — espejo de
   * `TicketResponseDto.fechaCierre` del backend, que ahora es
   * `@db.Timestamptz`, no `@db.Date`. `null` si está abierto o fue
   * reabierto. Ningún componente lo renderiza hoy (verificado); si algún
   * día se muestra el DÍA, hay que desplazar al horario argentino antes de
   * truncar — NUNCA `slice(0, 10)` sobre este ISO, que da el día UTC
   * (corregir-fecha-cierre-tickets).
   */
  fechaCierre: string | null;
  /**
   * Ubicación, texto libre (odd/ubicacion-sector-ticket). Desde odd/ticket-unificado
   * (L11) es la única, en cualquier tipo de ticket: la misma que muestra Edilicia.
   */
  ubicacion: string | null;
  /** Sector del cliente (odd/ubicacion-sector-ticket); `null` = sin sector. */
  sectorId: string | null;
  /**
   * Nombre del sector, resuelto por el backend aunque el sector esté
   * desactivado (`GET /sectores` solo trae los activos). `null` = sin sector.
   */
  sectorNombre: string | null;
  /**
   * Fecha objetivo de un ticket preventivo (odd/preventivo-anticipacion): la fecha del ciclo del
   * plan, aunque el ticket se haya generado antes. Día calendario (`@db.Date`): viaja como la
   * medianoche UTC y se muestra con `formatearFechaCalendario`. Informativa, sin SLA. `null` en los
   * tickets que no salen de un plan preventivo.
   */
  fechaObjetivo: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Instante del borrado lógico (odd/permisos-por-tipo-ticket, S8); `null` en un ticket activo.
   * Solo llega con valor en el filtro "Borrados", exclusivo de ADMINISTRADOR y ROOT.
   */
  borradoEn: string | null;
  /**
   * Puntaje (1-5) y comentario de la última respuesta CSAT (WU9.3, backend
   * ADR-C5/ADR-C8). AUSENTES sin `CSAT:LECTURA`, o si el TECNICO no tuvo el
   * ticket asignado — el gateo real ya lo hizo el backend; la UI ADEMÁS lo
   * esconde tras `useCan("CSAT:LECTURA")` como defensa en profundidad.
   */
  csatPuntaje?: number;
  csatComentario?: string | null;
}

export interface ListTicketsResponse {
  items: Ticket[];
  total: number;
  pagina: number;
  porPagina: number;
}

/** Filtros combinables de `GET /tickets` (espejo de `ListTicketsQueryDto`). */
export interface TicketsFiltros {
  estado?: string;
  tipo?: string;
  prioridad?: string;
  asignado?: string;
  ciclo?: string;
  fechaDesde?: string;
  fechaHasta?: string;
  busqueda?: string;
  /**
   * `true` («Buscar en comentarios»): `busqueda` mira también los comentarios de la actividad.
   * Ausente: solo título y descripción.
   */
  comentarios?: boolean;
  /**
   * `true`: solo los tickets borrados (S8). Exclusivo de ADMINISTRADOR y ROOT: el backend responde
   * 403 a cualquier otro, así que la pantalla no lo manda si el usuario no lo es.
   */
  borrados?: boolean;
  pagina?: number;
  porPagina?: number;
}

/** Entrada del timeline de un ticket (espejo de `OperacionResponseDto`). */
export interface OperacionTicket {
  id: string;
  ticketId: string;
  tipoOperacionId: string;
  descripcion: string | null;
  estadoAnteriorId: string | null;
  estadoNuevoId: string | null;
  autorId: string;
  /** Nombre de quien hizo el cambio (odd/autor-y-filtro-fechas, S1); `null` si no se resolvió. */
  autorNombre: string | null;
  autorApellido: string | null;
  esInterno: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

/** Adjunto subido (espejo de `ArchivoResponseDto`; `tamanoBytes` viaja como string, no cabe en bigint JSON). */
export interface ArchivoAdjunto {
  id: string;
  storageKey: string;
  nombreOriginal: string;
  mimeType: string;
  tamanoBytes: string;
  subidoPorId: string;
  createdAt: string;
}

export interface CrearTicketDto {
  titulo: string;
  descripcion?: string | null;
  tipoId: string;
  prioridadId: string;
  ticketReferenciaId?: string | null;
  /** Texto libre, hasta 255 (odd/ubicacion-sector-ticket). */
  ubicacion?: string | null;
  sectorId?: string | null;
  /** Ausente = `INTERNA` (odd/edilicia-obra-externa, S1). */
  modalidad?: ModalidadTicket;
}

/** PATCH parcial: en `ubicacion` y `sectorId`, `null` limpia y ausente no toca. */
export interface EditarTicketDto {
  titulo?: string;
  descripcion?: string | null;
  prioridadId?: string;
  ubicacion?: string | null;
  sectorId?: string | null;
  /** Ausente no toca; solo cambia sin tareas ni compras vinculadas. */
  modalidad?: ModalidadTicket;
}

export interface ComentarioDto {
  texto: string;
  esInterno?: boolean;
}

// ─── Catálogos (G1/G4 backend read-slice, sdd/beta-frontend/design ADR-5) ───

export interface TipoTicket {
  id: string;
  codigo: string;
  nombre: string;
  /** Módulo funcional dueño del tipo (B2: separación estricta por módulo). */
  modulo: Modulo;
  activo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Prioridad {
  id: string;
  codigo: string;
  nombre: string;
  color: string | null;
  orden: number;
  activo: boolean;
  /** Horas objetivo de SLA (movido de la tabla separada `sla_config` a `prioridades`). `null` = sin SLA aplicable. */
  slaHoras: number | null;
  slaActivo: boolean;
  /** Meta de primera respuesta en horas hábiles. `null` = sin meta. */
  slaPrimeraRespuestaHoras: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Estado {
  id: string;
  codigo: TicketEstadoCodigo;
  nombre: string;
  color: string | null;
  orden: number;
  activo: boolean;
}

/** Tipo de operación del timeline (CAMBIO_ESTADO/COMENTARIO/ASIGNACION/ADJUNTO/AVANCE_EDILICIO). */
export interface TipoOperacion {
  id: string;
  codigo: string;
  nombre: string;
  activo: boolean;
}

/** Usuario asignable del tenant (G2, `GET /usuarios`). `email` solo si el actor es ADMINISTRADOR o ROOT (R10). */
export interface UsuarioAsignable {
  id: string;
  nombre: string;
  apellido: string;
  rol: string;
  email?: string;
}

/**
 * Técnico elegible para atender un ticket (espejo de `TecnicoAsignable` del
 * backend, `GET /tickets/:id/asignables`, `GET /tickets/agentes`,
 * `GET /preventivo/planes/responsables`). Ya viene filtrado por tipo en el
 * backend — el combo lo muestra tal cual.
 */
export interface TecnicoAsignable {
  id: string;
  nombre: string;
  apellido: string;
}

/**
 * Equipo vinculado a un ticket de soporte (espejo de `EquipoDeTicketResponseDto`
 * del backend, `GET /soporte/:ticketId`). `equipo: null` = el ticket no tiene
 * satélite `ticket_soporte` o no tiene equipo asociado (ej. problemas de red/accesos).
 */
export interface EquipoDeTicket {
  id: string;
  nombre: string;
  numeroSerie: string | null;
}

export interface EquipoDeTicketResponse {
  equipo: EquipoDeTicket | null;
}

// ─── Tareas del ticket (odd/tareas-con-tecnico, T6) ───

/**
 * Una tarea del ticket (espejo de `TareaTicketResponseDto`,
 * `backend/src/tickets/interface/dtos/tarea-ticket.dto.ts`). Los nombres valen
 * `null` si no hay usuario o el backend no lo pudo resolver contra master.
 */
export interface TareaTicket {
  id: string;
  ticketId: string;
  descripcion: string;
  orden: number;
  tecnicoId: string | null;
  tecnicoNombre: string | null;
  tecnicoApellido: string | null;
  completada: boolean;
  completadaEn: string | null;
  completadaPorId: string | null;
  completadaPorNombre: string | null;
  completadaPorApellido: string | null;
  /** Porcentaje entero de la obra (odd/edilicia-obra-externa, S4); solo significa algo en EXTERNA. */
  peso: number;
  createdAt: string;
}

/** Una tarea de un certificado, con el peso COPIADO al emitir (odd/edilicia-obra-externa, S8). */
export interface TareaDeCertificado {
  tareaId: string;
  /** Descripción vigente de la tarea, o `null` si no se pudo resolver. */
  descripcion: string | null;
  peso: number;
}

/** Certificado de avance de obra (espejo de `CertificadoResponseDto`, odd/edilicia-obra-externa, S5-S8). */
export interface CertificadoAvance {
  id: string;
  ticketId: string;
  numero: number;
  porcentaje: number;
  vigente: boolean;
  emitidoPorId: string;
  emitidoPorNombre: string | null;
  emitidoPorApellido: string | null;
  emitidoEn: string;
  anuladoEn: string | null;
  anuladoPorId: string | null;
  anuladoPorNombre: string | null;
  anuladoPorApellido: string | null;
  motivoAnulacion: string | null;
  tareas: TareaDeCertificado[];
}

/** Avance sobre las tareas activas (espejo de `AvanceTareas` de `avance-tareas.ts`). */
export interface AvanceTareas {
  total: number;
  completadas: number;
  porcentaje: number;
}

/** Respuesta de `GET /tickets/:id/tareas`: tareas activas por `orden` y su avance. */
export interface TareasTicketResponse {
  items: TareaTicket[];
  avance: AvanceTareas;
}

// ─── Tiempo del técnico (odd/tasks/tiempo-tecnico.md, T4) ───

/** Causa de cierre de un tramo (espejo de `MOTIVOS_FIN_TRAMO` del backend). */
export type MotivoFinTramo = "REASIGNADO" | "DESASIGNADO" | "RESUELTO" | "CERRADO" | "CANCELADO";

/**
 * Un tramo del técnico en el ticket (espejo de `TramoTecnicoResponseDto`,
 * `backend/src/tickets/interface/dtos/tramo-tecnico.dto.ts`), en la respuesta de
 * `GET /tickets/:id/tramos-tecnico`. Un tramo abierto (`finAt: null`) está en curso: sin motivo,
 * medición, meta ni veredicto. `cumplido` solo existe en el que cerró en RESUELTO con meta.
 */
export interface TramoTecnico {
  id: string;
  tecnicoId: string;
  tecnicoNombre: string | null;
  tecnicoApellido: string | null;
  inicioAt: string;
  finAt: string | null;
  motivoFin: MotivoFinTramo | null;
  /** Segundos hábiles en el horario del técnico, sin la espera al cliente. */
  habilS: number | null;
  /** Meta del SLA del ticket al cerrar el tramo, en segundos. */
  metaS: number | null;
  cumplido: boolean | null;
}

/**
 * Grupo de estado de una compra (`GrupoEstadoCompra` del backend): solo una `ACTIVAS` bloquea el
 * ticket al que está vinculada (odd/ticket-unificado, S5).
 */
export type GrupoEstadoCompraVinculada = "ACTIVAS" | "COMPLETADAS" | "CANCELADAS";

/**
 * Compra vinculada a un ticket (`CompraDeTicketResponseDto`, `GET /tickets/:id/compras`,
 * odd/ticket-unificado): identidad mínima, su grupo de estado y si hoy bloquea el ticket. La ruta
 * exige `COMPRAS:LECTURA` (L19, L22).
 */
export interface CompraDeTicket {
  id: string;
  numero: string;
  grupo: GrupoEstadoCompraVinculada;
  bloquea: boolean;
}
