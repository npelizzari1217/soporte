/**
 * DTOs de entrada/salida para `TicketsController` (T6.6, PR6).
 *
 * `class-validator` valida el body en `POST`/`PATCH`; los query params de
 * `GET /tickets` se validan/transforman vía `class-transformer` (ver
 * `ValidationPipe({ transform: true })` global en `AppModule`).
 *
 * `@MaxLength` de `titulo` NO declara el límite: lo importa de
 * `TicketEntity`, que es la autoridad (fix defecto "límite de largo de
 * titulo"). El `VarChar(255)` de Postgres queda como último backstop.
 *
 * Tarea: T6.6 (PR6 — TicketsController + DTOs)
 */
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  IsIn,
  ValidateIf,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  TICKET_TITULO_MAX_LENGTH,
  TICKET_UBICACION_MAX_LENGTH,
  TicketEntity,
  MODALIDADES_TICKET,
  ModalidadTicket,
} from '../../domain/entities/ticket.entity';
import { OperacionTicketEntity } from '../../domain/entities/operacion-ticket.entity';
import { NombreUsuario } from './tarea-ticket.dto';
import { ArchivoEntity } from '../../domain/entities/archivo.entity';
import {
  derivarEstadoPrimeraRespuesta,
  derivarEstadoSla,
  EstadoPrimeraRespuestaDerivado,
  EstadoSlaDerivado,
} from '../../domain/policies/estado-sla-derivado.policy';

/** Body de `POST /tickets` (T4). */
export class CreateTicketDto {
  @IsString()
  @MinLength(1)
  @MaxLength(TICKET_TITULO_MAX_LENGTH)
  titulo!: string;

  @IsOptional()
  @IsString()
  descripcion?: string | null;

  @IsUUID()
  tipoId!: string;

  @IsUUID()
  prioridadId!: string;

  /** "Continúa de #X" (T11). Ticket cerrado del mismo tenant. */
  @IsOptional()
  @IsUUID()
  ticketReferenciaId?: string | null;

  /** Ubicación general, texto libre (odd/ubicacion-sector-ticket). */
  @IsOptional()
  @IsString()
  @MaxLength(TICKET_UBICACION_MAX_LENGTH)
  ubicacion?: string | null;

  /** Sector del cliente (odd/ubicacion-sector-ticket). Tiene que existir; no se exige activo. */
  @IsOptional()
  @IsUUID()
  sectorId?: string | null;

  /** Modalidad de ejecución (odd/edilicia-obra-externa S1). Ausente equivale a `'INTERNA'`. */
  // ValidateIf y no IsOptional: IsOptional deja pasar null, y un null volveria INTERNA al ticket.
  @ValidateIf((_, v: unknown) => v !== undefined)
  @IsIn(MODALIDADES_TICKET)
  modalidad?: ModalidadTicket;
}

/** Body de `PATCH /tickets/:id` (T8) — PATCH parcial, `estado` NUNCA se edita acá. */
export class EditTicketDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(TICKET_TITULO_MAX_LENGTH)
  titulo?: string;

  @IsOptional()
  @IsString()
  descripcion?: string | null;

  @IsOptional()
  @IsUUID()
  prioridadId?: string;

  /** Ubicación general (odd/ubicacion-sector-ticket). `null` limpia; ausente no toca. */
  @IsOptional()
  @IsString()
  @MaxLength(TICKET_UBICACION_MAX_LENGTH)
  ubicacion?: string | null;

  /** Sector del cliente (odd/ubicacion-sector-ticket). `null` limpia; ausente no toca. */
  @IsOptional()
  @IsUUID()
  sectorId?: string | null;

  /** Modalidad (odd/edilicia-obra-externa S1). Solo cambia sin tareas ni compras; ausente no toca. */
  // ValidateIf y no IsOptional: IsOptional deja pasar null, y un null volveria INTERNA al ticket.
  @ValidateIf((_, v: unknown) => v !== undefined)
  @IsIn(MODALIDADES_TICKET)
  modalidad?: ModalidadTicket;
}

/** Body de `PATCH /tickets/:id/estado` (T9, T10, T12) — transición de estado. */
export class TransitionTicketStateDto {
  @IsString()
  @MinLength(1)
  nuevoEstadoCodigo!: string;
}

/** Body de `PATCH /tickets/:id/asignar` (T14, T15) — asignación manual. */
export class AsignarTicketDto {
  @IsUUID()
  asignadoId!: string;
}

/** Body de `POST /tickets/:id/comentarios` (T16, T17) — comentario público/interno. */
export class CreateComentarioDto {
  @IsString()
  @MinLength(1)
  texto!: string;

  /** `true` = nota interna (requiere `ticket:observar`, T17). Default `false` (T16). */
  @IsOptional()
  @IsBoolean()
  esInterno?: boolean;
}

/** Query params de `GET /tickets` (T7) — filtros combinables + paginación. */
export class ListTicketsQueryDto {
  @IsOptional()
  @IsUUID()
  estado?: string;

  /** UUID de un único tipo de ticket. Filtro AND — combinar con `estado`/`prioridad`/etc. */
  @IsOptional()
  @IsUUID()
  tipo?: string;

  @IsOptional()
  @IsUUID()
  prioridad?: string;

  @IsOptional()
  @IsUUID()
  asignado?: string;

  @IsOptional()
  @IsUUID()
  ciclo?: string;

  @IsOptional()
  @IsDateString()
  fechaDesde?: string;

  @IsOptional()
  @IsDateString()
  fechaHasta?: string;

  /** Búsqueda por palabras en título y descripción (ILIKE — B1); ver `comentarios`. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  busqueda?: string;

  /**
   * `?comentarios=true` («Buscar en comentarios»): `busqueda` mira también los comentarios de la
   * actividad (los internos, solo sobre los tipos con OBSERVAR). Cualquier otro valor se lee como
   * `false`, que deja la búsqueda en título y descripción.
   */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === true || value === 'true')
  comentarios?: boolean;

  /**
   * `?borrados=true`: solo los tickets borrados (odd/permisos-por-tipo-ticket, S8), exclusivo de
   * ADMINISTRADOR y ROOT (403 para el resto). Cualquier otro valor se lee como `false`.
   */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === true || value === 'true')
  borrados?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pagina?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  porPagina?: number;
}

/**
 * Query params de `GET /tickets/export` (sdd/exportar-listados-csv) — los
 * MISMOS filtros de `ListTicketsQueryDto`, SIN `pagina`/`porPagina`: la
 * exportación siempre trae el universo filtrado completo, nunca una página.
 */
export class ExportarTicketsQueryDto {
  @IsOptional()
  @IsUUID()
  estado?: string;

  @IsOptional()
  @IsUUID()
  tipo?: string;

  @IsOptional()
  @IsUUID()
  prioridad?: string;

  @IsOptional()
  @IsUUID()
  asignado?: string;

  @IsOptional()
  @IsUUID()
  ciclo?: string;

  @IsOptional()
  @IsDateString()
  fechaDesde?: string;

  @IsOptional()
  @IsDateString()
  fechaHasta?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  busqueda?: string;

  /** Igual que en `ListTicketsQueryDto`: solo `"true"` suma los comentarios a la búsqueda. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === true || value === 'true')
  comentarios?: boolean;
}

/**
 * Query params de `GET /tickets/agentes`: el tipo filtrado en el listado, si lo hay. Mismo nombre
 * (`tipo`) que en `ListTicketsQueryDto`, porque el front manda el valor de la URL tal cual.
 */
export class ListarAgentesQueryDto {
  @IsOptional()
  @IsUUID()
  tipo?: string;
}

/** Response shape unificado de un ticket (T4-T8). */
export interface TicketResponseDto {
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
  /** `true` si el ticket lo abrió un solicitante externo. */
  solicitanteEsExterno: boolean;
  asignadoId: string | null;
  /** Resuelto batch cross-DB (sdd/beta-frontend item 2). `null` = no resuelto (ver `NombresResueltos`). */
  solicitanteNombre: string | null;
  solicitanteApellido: string | null;
  /** `null` si `asignadoId` es `null`, o si el usuario no se pudo resolver. */
  asignadoNombre: string | null;
  asignadoApellido: string | null;
  /** Ubicación general, texto libre (odd/ubicacion-sector-ticket). */
  ubicacion: string | null;
  /** Sector del cliente (odd/ubicacion-sector-ticket). */
  sectorId: string | null;
  /** Modalidad de ejecución (odd/edilicia-obra-externa S1). */
  modalidad: ModalidadTicket;
  /**
   * Nombre del sector, resuelto en lote por el backend: `GET /sectores` trae solo los activos y un
   * sector desactivado se vería vacío. `null` si el ticket no tiene sector o no se resolvió.
   */
  sectorNombre: string | null;
  /**
   * Fecha objetivo del ticket preventivo (odd/preventivo-anticipacion S2): la fecha del ciclo del
   * plan. Día calendario, no instante: viaja como el ISO de la medianoche UTC de ese día (columna
   * `@db.Date`), y se muestra leyendo sus primeros 10 caracteres, nunca con la zona del navegador.
   * Informativa, sin SLA. `null` si el ticket no salió de un plan preventivo.
   */
  fechaObjetivo: string | null;
  /**
   * Teléfono del solicitante externo. Viaja SOLO en el detalle (`GET /tickets/:id`): el listado
   * no lo trae (ausente). En el detalle es `null` si no es externo o no cargó teléfono.
   */
  solicitanteTelefono?: string | null;
  /**
   * `true` si el ticket tiene una compra vinculada activa, que frena sus tareas (odd/ticket-unificado,
   * S5). Viaja SOLO en el detalle (`GET /tickets/:id`), a todo el que ve el ticket: no exige
   * `COMPRAS:LECTURA` y no dice qué compra lo bloquea (L19). Ausente en el listado y en las
   * respuestas de las escrituras.
   */
  bloqueada?: boolean;
  /**
   * `true` si la modalidad se puede cambiar hoy: sin tareas activas ni compras vinculadas
   * (odd/edilicia-obra-externa, S1). Viaja SOLO en el detalle, con el mismo criterio que `bloqueada`.
   */
  modalidadEditable?: boolean;
  /** Calculado por el módulo SLA. `null` = sin SLA aplicable/calculado aún (sdd/beta-frontend item 2). */
  slaVenceAt: string | null;
  /** Desnormalizado, recalculado por el módulo SLA (sdd/beta-frontend item 2). */
  vencido: boolean;
  /** Estado SLA derivado (ADR-8): lo que se muestra; `vencido` queda como deduplicador del mail. */
  sla: { estado: EstadoSlaDerivado; venceAt: string | null };
  /** Primera respuesta derivada (ADR-8). `SIN_META` = sin badge (preventivo o prioridad sin meta). */
  primeraRespuesta: {
    estado: EstadoPrimeraRespuestaDerivado;
    venceAt: string | null;
    at: string | null;
  };
  /**
   * Instante (no día) en que el ticket transicionó a un estado de cierre;
   * `null` si está abierto o fue reabierto. Viaja como ISO-8601 completo
   * (`.toISOString()`) — la columna es `@db.Timestamptz`, no `@db.Date`.
   * Quien necesite mostrar el DÍA debe derivarlo con el offset argentino
   * (ver `diaArgentinoCsv` en `shared/infrastructure/csv/csv.ts`); NUNCA
   * `slice(0, 10)` sobre este ISO, que da el día UTC y reintroduce el bug
   * de la ventana 21:00–23:59 ART (corregir-fecha-cierre-tickets).
   */
  fechaCierre: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Instante del borrado lógico (odd/permisos-por-tipo-ticket, S8); `null` en un ticket activo. Solo
   * llega con valor en el filtro "Borrados" del listado, que es exclusivo de ADMINISTRADOR y ROOT.
   */
  borradoEn: string | null;
  /**
   * Puntaje (1-5) y comentario de la última respuesta CSAT (WU9.2,
   * ADR-C5/ADR-C8). AUSENTES sin `CSAT:LECTURA`, o si el TECNICO no tuvo el
   * ticket asignado, o si el ticket no tiene ninguna respuesta registrada.
   */
  csatPuntaje?: number;
  csatComentario?: string | null;
}

/**
 * Proyección de nombres resueltos batch (cross-DB, sdd/beta-frontend item 2)
 * para enriquecer `TicketResponseDto` sin acoplar `toTicketResponseDto` a un
 * puerto de infraestructura — `undefined` = no resuelto (usuario removido o
 * batch no solicitado, campos de nombre viajan `null` en la respuesta).
 */
export interface NombresResueltos {
  solicitante?: { nombre: string; apellido: string };
  /** Solicitante externo: solo tiene un nombre (sin apellido). */
  solicitanteExterno?: { nombre: string };
  asignado?: { nombre: string; apellido: string };
  /** Sector del ticket (odd/ubicacion-sector-ticket), incluso si está desactivado. */
  sector?: { nombre: string };
}

/** Response de `GET /tickets` — envoltorio con metadata de paginación (T7). */
export interface ListTicketsResponseDto {
  items: TicketResponseDto[];
  total: number;
  pagina: number;
  porPagina: number;
}

/**
 * Convierte una `TicketEntity` de dominio al shape de respuesta HTTP
 * unificado. `nombres` es OPCIONAL (sdd/beta-frontend item 2) — si el
 * caller no resolvió el batch de nombres (o el usuario no se encontró), los
 * 4 campos de nombre viajan `null` (aditivo, retrocompatible).
 *
 * `csat` (WU9.2, ADR-C5) es OPCIONAL/`null` — cuando no viene, `csatPuntaje`/
 * `csatComentario` quedan AUSENTES del objeto (no `undefined`: ausentes),
 * mismo criterio de gateo por payload que `MetricasResult` (WU9.1).
 */
export function toTicketResponseDto(
  ticket: TicketEntity,
  nombres: NombresResueltos | undefined,
  csat: { puntaje: number; comentario: string | null } | null | undefined,
  solicitanteTelefono: string | null | undefined,
  estadoCodigo: string,
  ahora: Date = new Date(),
): TicketResponseDto {
  const reloj = ticket.relojSla;
  const primeraRespuestaVenceAt = reloj?.primeraRespuestaVenceAt ?? null;
  const primeraRespuestaAt = reloj?.primeraRespuestaAt ?? null;
  const estadoSla = derivarEstadoSla(
    {
      slaVenceAt: ticket.slaVenceAt,
      fechaCierre: ticket.fechaCierre,
      cumplido: reloj?.cumplido ?? null,
    },
    estadoCodigo,
    ahora,
  );
  return {
    id: ticket.id,
    numero: ticket.numero,
    titulo: ticket.titulo,
    descripcion: ticket.descripcion,
    tipoId: ticket.tipoId,
    estadoId: ticket.estadoId,
    prioridadId: ticket.prioridadId,
    cicloId: ticket.cicloId,
    ticketReferenciaId: ticket.ticketReferenciaId,
    solicitanteId: ticket.solicitanteId,
    solicitanteExternoId: ticket.solicitanteExternoId,
    solicitanteEsExterno: ticket.solicitanteExternoId !== null,
    asignadoId: ticket.asignadoId,
    solicitanteNombre: nombres?.solicitante?.nombre ?? nombres?.solicitanteExterno?.nombre ?? null,
    solicitanteApellido: nombres?.solicitante?.apellido ?? null,
    asignadoNombre: nombres?.asignado?.nombre ?? null,
    asignadoApellido: nombres?.asignado?.apellido ?? null,
    ubicacion: ticket.ubicacion,
    sectorId: ticket.sectorId,
    modalidad: ticket.modalidad,
    sectorNombre: nombres?.sector?.nombre ?? null,
    fechaObjetivo: ticket.fechaObjetivo ? ticket.fechaObjetivo.toISOString() : null,
    slaVenceAt: ticket.slaVenceAt ? ticket.slaVenceAt.toISOString() : null,
    vencido: ticket.vencido,
    sla: {
      estado: estadoSla,
      // En pausa no hay vencimiento vigente: el guardado se recalcula al reanudar.
      venceAt:
        estadoSla === 'EN_PAUSA' || !ticket.slaVenceAt ? null : ticket.slaVenceAt.toISOString(),
    },
    primeraRespuesta: {
      estado: derivarEstadoPrimeraRespuesta(
        { venceAt: primeraRespuestaVenceAt, at: primeraRespuestaAt },
        ahora,
      ),
      venceAt: primeraRespuestaVenceAt ? primeraRespuestaVenceAt.toISOString() : null,
      at: primeraRespuestaAt ? primeraRespuestaAt.toISOString() : null,
    },
    fechaCierre: ticket.fechaCierre ? ticket.fechaCierre.toISOString() : null,
    createdAt: ticket.createdAt.toISOString(),
    updatedAt: ticket.updatedAt.toISOString(),
    borradoEn: ticket.deletedAt ? ticket.deletedAt.toISOString() : null,
    ...(solicitanteTelefono !== undefined ? { solicitanteTelefono } : {}),
    ...(csat ? { csatPuntaje: csat.puntaje, csatComentario: csat.comentario } : {}),
  };
}

/** Response shape de una entrada del timeline (comentario/cambio de estado/asignación/adjunto — T16-T18). */
export interface OperacionResponseDto {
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

/**
 * Convierte una `OperacionTicketEntity` de dominio al shape de respuesta HTTP unificado.
 *
 * @param operacion Operación del ticket.
 * @param nombres Nombres de usuarios ya resueltos en lote; el autor que falte queda en `null`.
 * @returns La entrada del timeline con el nombre de su autor.
 */
export function toOperacionResponseDto(
  operacion: OperacionTicketEntity,
  nombres: ReadonlyMap<string, NombreUsuario>,
): OperacionResponseDto {
  const autor = nombres.get(operacion.autorId);
  return {
    id: operacion.id,
    ticketId: operacion.ticketId,
    tipoOperacionId: operacion.tipoOperacionId,
    descripcion: operacion.descripcion,
    estadoAnteriorId: operacion.estadoAnteriorId,
    estadoNuevoId: operacion.estadoNuevoId,
    autorId: operacion.autorId,
    autorNombre: autor?.nombre ?? null,
    autorApellido: autor?.apellido ?? null,
    esInterno: operacion.esInterno,
    metadata: operacion.metadata,
    createdAt: operacion.createdAt.toISOString(),
  };
}

/** Response shape de un adjunto subido (T20-T22, PR10). `tamanoBytes` viaja como string (JSON no soporta `bigint`). */
export interface ArchivoResponseDto {
  id: string;
  storageKey: string;
  nombreOriginal: string;
  mimeType: string;
  tamanoBytes: string;
  subidoPorId: string;
  createdAt: string;
}

/** Convierte una `ArchivoEntity` de dominio al shape de respuesta HTTP unificado. */
export function toArchivoResponseDto(archivo: ArchivoEntity): ArchivoResponseDto {
  return {
    id: archivo.id,
    storageKey: archivo.storageKey,
    nombreOriginal: archivo.nombreOriginal,
    mimeType: archivo.mimeType,
    tamanoBytes: archivo.tamanoBytes.toString(),
    subidoPorId: archivo.subidoPorId,
    createdAt: archivo.createdAt.toISOString(),
  };
}
