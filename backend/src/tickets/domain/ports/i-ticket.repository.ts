import { TicketEntity } from '../entities/ticket.entity';

/**
 * Alcance por tipo de un listado o de un agregado de tickets (odd/permisos-por-tipo-ticket, D5 e),
 * ya resuelto por la capa de aplicación (`alcanceDeListado`). Entra un ticket de un tipo de
 * `tiposVerTodos`, o uno de un tipo de `tiposPorFila` que cumple la regla de fila de `actorId` (la
 * misma que `esVisiblePara`: lo solicitó, es su responsable o es el técnico de una tarea activa). Un
 * tipo que no figura en ninguna de las dos listas no entra. Lo aplica la base, en la misma consulta
 * que pagina, cuenta o agrega: nunca se filtra en memoria.
 */
export interface AlcanceListadoTickets {
  actorId: string;
  /** Tipos con `LECTURA` y `VER_TODOS`: todas sus filas. */
  tiposVerTodos: readonly string[];
  /** Tipos con `LECTURA` sin `VER_TODOS`: solo las filas que cumplen la regla de fila. */
  tiposPorFila: readonly string[];
  /**
   * Tipos con `LECTURA` y `OBSERVAR`: la búsqueda de texto también mira sus comentarios internos.
   * Ausente = ninguno (falla cerrado: solo comentarios públicos).
   */
  tiposObservar?: readonly string[];
}

/**
 * TicketFiltros — filtros opcionales combinables (AND) para
 * `ITicketRepository.findAll`. Omitir un campo = no filtrar por él.
 *
 * Ampliado respecto a la referencia probada (soporte1) con `estadoId`,
 * `asignadoId` y `alcance` (scope por tipo y filtros de la lista de
 * tickets).
 *
 * Ref spec: sdd/tickets-core/spec T7. Ref design: "Firmas TS clave".
 * Tarea: T3.7.
 */
export interface TicketFiltros {
  /** UUID de estado exacto. */
  estadoId?: string;
  /** UUIDs de tipos de ticket; vacío/undefined = todos los tipos. */
  tiposIds?: string[];
  /** UUID de prioridad exacta. */
  prioridadId?: string;
  /** UUID del usuario asignado. */
  asignadoId?: string;
  /**
   * Término de búsqueda de texto libre. Filtra por coincidencia
   * case-insensitive (`ILIKE`) por palabras: cada palabra debe aparecer en
   * `titulo` o `descripcion`, o también en un comentario de la actividad si
   * `busquedaEnComentarios` es `true`. Vacío/undefined = sin filtro de texto.
   */
  busqueda?: string;
  /**
   * `true` suma a `busqueda` los comentarios de la actividad (los internos solo sobre
   * `alcance.tiposObservar`, o todos sin alcance). Opt-in: ausente o `false`, la búsqueda mira
   * solo `titulo`/`descripcion`. La API v1 nunca lo enciende: su contrato publicado busca solo ahí
   * y no expone comentarios.
   */
  busquedaEnComentarios?: boolean;
  /**
   * Alcance por tipo del actor (odd/permisos-por-tipo-ticket, D5 e). Lo deriva
   * `ListarTicketsUseCase` de los permisos por tipo del actor, nunca el caller HTTP.
   * `undefined` = sin restricción (ROOT y ADMINISTRADOR).
   */
  alcance?: AlcanceListadoTickets;
  /** Límite inferior del rango (inclusive), sobre created_at. */
  fechaDesde?: Date;
  /** Límite superior del rango (inclusive), sobre created_at. */
  fechaHasta?: Date;
  /**
   * UUID de `ciclos_cliente`. El caller resuelve este valor: cicloId
   * explícito (histórico) o el ciclo ACTIVO por default (T7).
   */
  cicloId?: string;
  /**
   * `true`: solo los tickets dados de baja (filtro "Borrados", odd/permisos-por-tipo-ticket S8);
   * ausente o `false`: solo los activos. Quién puede pedirlo lo decide `ListarTicketsUseCase`.
   */
  borrados?: boolean;
  /** Paginación: cantidad máxima de filas a retornar. `undefined` = sin límite. */
  limit?: number;
  /** Paginación: cantidad de filas a saltear. `undefined` = 0. */
  offset?: number;
}

/**
 * ITicketRepository — puerto de persistencia para la entidad Ticket.
 *
 * Definido en la capa de dominio: sin imports de Prisma ni NestJS.
 * La implementación concreta (`PrismaTicketRepository`, PR5) obtiene su
 * PrismaClient desde `TenantContext.getClient()`.
 *
 * Ref spec: sdd/tickets-core/spec (Área B, T4-T8). Ref design: "Firmas TS
 * clave", ADR-5 (concurrencia de `numero`). Tarea: T3.7.
 */
export interface ITicketRepository {
  /**
   * Busca un ticket por su identificador técnico (UUIDv7).
   * Retorna null si no existe. Incluye tickets soft-deleted.
   */
  findById(id: string): Promise<TicketEntity | null>;

  /**
   * Versión POR LOTE de `findById`: resuelve VARIOS tickets de una sola vez y
   * devuelve `Map<id, ticket>`. Igual que `findById`, incluye soft-deleted.
   *
   * POR LOTE A PROPÓSITO: la usan los listados que resuelven el ticket base de
   * un satélite (hoy `ListarReparacionesUseCase`). Con `findById` dentro del
   * loop, esa resolución costaba una consulta por fila; con esta cuesta UNA,
   * sin importar el tamaño de la página.
   *
   * `Map` y no `TicketEntity[]`: el consumidor siempre necesita el acceso por
   * id (es un join en memoria contra el satélite dueño del `ticketId`), y una
   * lista lo obligaría a recorrerla por cada fila — un O(n²) que sólo cambia
   * consultas por CPU. El Map además hace explícita la ausencia sin pedir un
   * hueco `null` en la lista.
   *
   * Los ids sin ticket NO aparecen en el Map: la ausencia es el `null` que
   * devolvía `findById`. Con `ids` vacío no consulta nada y devuelve un Map
   * vacío.
   */
  findByIds(ids: string[]): Promise<Map<string, TicketEntity>>;

  /**
   * Busca un ticket por su número legible (ej. "SOP-2026-00042").
   * Retorna null si no existe.
   */
  findByNumero(numero: string): Promise<TicketEntity | null>;

  /**
   * Retorna el último número de secuencia LOCAL (tenant+tipo+año) para el
   * `tipoId` y `anio` dados. Usado por `NumeradorTicket.generarNumero`.
   * Retorna 0 si no hay tickets previos de ese tipo en ese año.
   */
  findLastSecuencia(tipoId: string, anio: number): Promise<number>;

  /**
   * Retorna los tickets del tenant activo que cumplen los filtros
   * combinables (AND), ordenados por `created_at DESC`. Excluye
   * soft-deleted, salvo con `filtros.borrados`, que trae solo esos. `filtros.limit`/`filtros.offset` aplican paginación
   * (T7 — `ListarTicketsUseCase`).
   */
  findAll(filtros?: TicketFiltros): Promise<TicketEntity[]>;

  /**
   * Retorna la cantidad total de tickets que cumplen los filtros
   * combinables (AND), IGNORANDO `limit`/`offset` (cuenta el total real
   * para metadata de paginación, T7).
   */
  count(filtros?: TicketFiltros): Promise<number>;

  /**
   * Visibilidad de un ticket para un actor SIN `VER_TODOS` sobre su tipo: true si lo
   * solicitó o si es el técnico de una tarea activa (no dada de baja) del ticket
   * (odd/tareas-con-tecnico, CA10). Es la misma definición que la regla de fila
   * del filtro `alcance` del listado. No mira permisos ni la baja lógica del ticket:
   * eso lo resuelve el caller (`esTicketVisiblePara`).
   */
  esVisiblePara(ticketId: string, actorId: string): Promise<boolean>;

  /**
   * Toma el lock de fila del ticket hasta el fin de la transacción activa (odd/estado-por-tareas,
   * S6). Serializa a quienes cambian las tareas de un mismo ticket, para que "¿quedan tareas
   * pendientes?" se evalúe sobre lo que el otro ya escribió. Solo tiene sentido dentro de
   * `ITenantTransactionRunner.run`; fuera de una transacción el lock se libera enseguida y no
   * protege nada. Un id inexistente no falla: no hay fila que bloquear.
   */
  bloquear(id: string): Promise<void>;

  /**
   * Persiste el ticket (upsert: crea si no existe, actualiza si existe).
   * El repositorio decide INSERT vs UPDATE según el id.
   */
  save(ticket: TicketEntity): Promise<void>;

  /**
   * Baja lógica: setea `deleted_at`. NO elimina la fila.
   */
  delete(id: string): Promise<void>;

  /**
   * Borrado lógico condicionado (odd/permisos-por-tipo-ticket, S8): setea `deleted_at = ahora` solo
   * si el ticket sigue activo. No toca ninguna otra columna, así que el estado y el resto de los
   * datos quedan como estaban. `false` si no había un ticket activo con ese id (otro lo borró en el
   * medio): el caso de uso responde 404 sin escribir el historial dos veces.
   */
  borrarSiActivo(id: string, ahora: Date): Promise<boolean>;

  /**
   * Recuperación de un ticket borrado (S8): limpia `deleted_at` solo si estaba dado de baja. El
   * ticket vuelve con el estado que tenía, porque el borrado no lo cambió. `false` si no había un
   * ticket borrado con ese id.
   */
  recuperarSiBorrado(id: string, ahora: Date): Promise<boolean>;
}

/** Token de inyección de dependencias para ITicketRepository en NestJS. */
export const TICKET_REPOSITORY = Symbol('TICKET_REPOSITORY');
