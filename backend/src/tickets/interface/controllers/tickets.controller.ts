/**
 * TicketsController — entry point HTTP del CRUD lectura/creación, transición
 * de estado y asignación de tickets (T4, T6, T7, T8 — PR6; T9/T10 — PR7;
 * T14/T15 — PR8).
 *
 * Rutas:
 *   POST   /tickets            → CrearTicketUseCase (`ALTAS` sobre el tipo elegido)
 *   GET    /tickets            → ListarTicketsUseCase (tipos con `LECTURA`; fila sin `VER_TODOS`)
 *   GET    /tickets/export     → ExportarTicketsUseCase (mismo alcance que el listado)
 *   GET    /tickets/permisos-por-tipo → ObtenerPermisosPorTipoUseCase (acciones de la sesión)
 *   GET    /tickets/agentes    → ListarAgentesFiltroTicketsUseCase (opciones del filtro "Asignado")
 *   GET    /tickets/:id        → ObtenerTicketUseCase (`LECTURA` sobre su tipo y fila), con `bloqueada`
 *   PATCH  /tickets/:id        → EditarTicketUseCase (`MODIFICACION` sobre su tipo)
 *   PATCH  /tickets/:id/estado → TransicionarEstadoUseCase (`TRANSICIONAR` sobre su tipo)
 *   PATCH  /tickets/:id/asignar → AsignarTicketUseCase (`ASIGNAR` sobre su tipo)
 *   DELETE /tickets/:id        → BorrarTicketUseCase (`BORRADO` sobre su tipo; borrado lógico)
 *   POST   /tickets/:id/recuperar → RecuperarTicketUseCase (solo ADMINISTRADOR y ROOT)
 *
 * Guards a nivel de controller: `JwtAuthGuard` + `TenantGuard` + `AccionesGuard`.
 * Ninguna ruta declara `@RequiereAcciones` (odd/permisos-por-tipo-ticket, D5 d):
 * la ruta exige solo autenticación y tenant, y `AccionesGuard` queda como
 * pass-through. Todo lo demás lo deciden los casos de uso con los permisos por
 * tipo del actor (D5 a-c, e), que `CargadorAlcanceTicket` lee por request de la
 * base del tenant: el listado y la exportación traen solo los tipos con
 * `LECTURA` (todas las filas con `VER_TODOS`, si no la regla de fila); el alta
 * exige `ALTAS` sobre el tipo elegido (403); una operación sobre un ticket
 * existente responde 404 si el actor no lo ve y 403 si le falta la acción sobre
 * su tipo. Las celdas `TICKETS:*` del JWT no entran en ninguna de esas
 * decisiones.
 *
 * El controller no tiene lógica de negocio: solo traduce HTTP ↔ use case y
 * mapea `DomainError` → `HttpException` (presentación).
 *
 * Tarea: T6.6 (PR6 — CRUD lectura/creación), T7.5 (PR7), T8.5 (PR8)
 */
import { TicketExternoConTareasSinCertificarError } from '../../domain/errors/certificados.errors';
import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UnprocessableEntityException,
  UseGuards,
  StreamableFile,
} from '@nestjs/common';
import { FormatoExport } from '../../../shared/application/armar-export';
import { entregarExport } from '../../../shared/interface/export/entregar-export';
import { ParseFormatoExportPipe } from '../../../shared/interface/export/formato-export.pipe';
import { CrearTicketUseCase } from '../../application/use-cases/crear-ticket.use-case';
import { ObtenerTicketUseCase } from '../../application/use-cases/obtener-ticket.use-case';
import { ListarTicketsUseCase } from '../../application/use-cases/listar-tickets.use-case';
import { BorrarTicketUseCase } from '../../application/use-cases/borrar-ticket.use-case';
import { RecuperarTicketUseCase } from '../../application/use-cases/recuperar-ticket.use-case';
import { EditarTicketUseCase } from '../../application/use-cases/editar-ticket.use-case';
import { TransicionarEstadoUseCase } from '../../application/use-cases/transicionar-estado.use-case';
import { AsignarTicketUseCase } from '../../application/use-cases/asignar-ticket.use-case';
import { AsignarYPonerEnProcesoUseCase } from '../../application/use-cases/asignar-y-poner-en-proceso.use-case';
import {
  ListarTecnicosAsignablesUseCase,
  TecnicoAsignable,
} from '../../application/use-cases/listar-tecnicos-asignables.use-case';
import { CrearComentarioUseCase } from '../../application/use-cases/crear-comentario.use-case';
import { ListarTimelineUseCase } from '../../application/use-cases/listar-timeline.use-case';
import { ExportarTicketsUseCase } from '../../application/use-cases/exportar-tickets.use-case';
import { ListarAgentesFiltroTicketsUseCase } from '../../application/use-cases/listar-agentes-filtro-tickets.use-case';
import { ObtenerCsatTicketUseCase } from '../../../csat/application/use-cases/obtener-csat-ticket.use-case';
import {
  AsignarTicketDto,
  CreateComentarioDto,
  CreateTicketDto,
  EditTicketDto,
  ExportarTicketsQueryDto,
  ListarAgentesQueryDto,
  ListTicketsQueryDto,
  ListTicketsResponseDto,
  NombresResueltos,
  OperacionResponseDto,
  TicketResponseDto,
  TransitionTicketStateDto,
  toOperacionResponseDto,
  toTicketResponseDto,
} from '../dtos/ticket.dto';
import { OperacionTicketEntity } from '../../domain/entities/operacion-ticket.entity';
import { instanteDesde, instanteHasta } from '../filtro-fechas';
import {
  TicketNoEncontradoError,
  TipoTicketNoEncontradoError,
  TipoTicketNoPermitidoEnAltaError,
  PrioridadNoEncontradaError,
  TicketReferenciaInvalidaError,
  SectorTicketInexistenteError,
  ModalidadNoEditableError,
  SolicitanteInvalidoError,
  SinCicloActivoError,
  SecuenciaAgotadaError,
  TipoTicketDesconocidoError,
  EstadoDestinoInvalidoError,
  TransicionInvalidaError,
  AsignadoInvalidoError,
  AsignadoNoElegibleError,
  TicketCerradoNoReasignableError,
  TicketSoloComentariosError,
  ArchivoTamanoCeroError,
  TipoArchivoNoPermitidoError,
  TicketBloqueadoParaEdicionError,
  AccionSobreTipoNoPermitidaError,
  SolicitanteExternoInvalidoError,
  ExportacionDemasiadoGrandeError,
  TicketConPendientesNoBorrableError,
  TicketPreventivoNoBorrableError,
  TicketsBorradosSoloAdministradorError,
  ListaDeAgentesNoPermitidaError,
} from '../../domain/errors/tickets.errors';
import { JwtAuthGuard } from '../../../auth/infrastructure/guards/jwt-auth.guard';
import { TenantGuard } from '../../../auth/infrastructure/guards/tenant.guard';
import { AccionesGuard } from '../../../auth/infrastructure/guards/acciones.guard';
import { CurrentUser } from '../../../auth/infrastructure/guards/decorators';
import { JwtPayload } from '../../../auth/domain/ports/i-token.service';
import { puedeEjecutar } from '../../../auth/domain/permisos.util';
import { DomainError } from '../../../shared/domain/result';
import {
  IUsuarioMasterChecker,
  USUARIO_MASTER_CHECKER,
} from '../../domain/ports/i-usuario-master.checker';
import {
  ISolicitanteExternoRepository,
  SOLICITANTE_EXTERNO_REPOSITORY,
} from '../../domain/ports/i-solicitante-externo.repository';
import { ESTADO_REPOSITORY, IEstadoRepository } from '../../domain/ports/i-estado.repository';
import {
  BLOQUEO_TICKET_REPOSITORY,
  IBloqueoTicketRepository,
} from '../../domain/ports/i-bloqueo-ticket.repository';
import { ConsultaModalidadEditable } from '../../application/services/modalidad-editable';
import {
  ISectorRepository,
  SECTOR_REPOSITORY,
} from '../../../sectores/domain/ports/i-sector.repository';
import { CargadorAlcanceTicket } from '../alcance-ticket';
import {
  ObtenerPermisosPorTipoUseCase,
  PermisosPorTipoSesion,
} from '../../application/use-cases/obtener-permisos-por-tipo.use-case';

/** WU9.2 (ADR-C5): gateo del puntaje/comentario CSAT POR CAMPO, no por decorador. */
const ACCION_CSAT_LECTURA = 'CSAT:LECTURA';

/** Mapea un `DomainError` de los use cases de tickets a la `HttpException` correspondiente. */
export function toHttpException(
  error: DomainError,
): NotFoundException | UnprocessableEntityException | ConflictException | ForbiddenException {
  if (error instanceof TicketNoEncontradoError) {
    return new NotFoundException(error.message);
  }
  if (
    error instanceof TicketBloqueadoParaEdicionError ||
    error instanceof AccionSobreTipoNoPermitidaError ||
    error instanceof TicketsBorradosSoloAdministradorError ||
    error instanceof ListaDeAgentesNoPermitidaError
  ) {
    return new ForbiddenException(error.message);
  }
  if (
    error instanceof TipoTicketNoEncontradoError ||
    error instanceof TipoTicketNoPermitidoEnAltaError ||
    error instanceof PrioridadNoEncontradaError ||
    error instanceof TicketReferenciaInvalidaError ||
    error instanceof SectorTicketInexistenteError ||
    error instanceof ModalidadNoEditableError ||
    error instanceof SolicitanteInvalidoError ||
    error instanceof TipoTicketDesconocidoError ||
    error instanceof EstadoDestinoInvalidoError ||
    error instanceof TransicionInvalidaError ||
    error instanceof AsignadoInvalidoError ||
    error instanceof AsignadoNoElegibleError ||
    error instanceof TicketCerradoNoReasignableError ||
    // RESUELTO, CERRADO o CANCELADO con un actor que no es administrador
    // (odd/cerrado-solo-comentarios): lo usan también adjuntos y tareas.
    error instanceof TicketSoloComentariosError ||
    error instanceof ArchivoTamanoCeroError ||
    error instanceof TipoArchivoNoPermitidoError ||
    // Exportación a CSV (sdd/exportar-listados-csv, decisión D2): cae igual
    // en 422 por el default, pero se lista explícito como los demás — el
    // default existe para el error que NADIE mapeó, no para ahorrarse una
    // línea en uno conocido.
    error instanceof ExportacionDemasiadoGrandeError ||
    // Formulario público (sdd/formulario-publico-qr, WU-6): datos del externo inválidos.
    error instanceof SolicitanteExternoInvalidoError ||
    // Borrado (odd/permisos-por-tipo-ticket, S8): tareas pendientes o compras vinculadas, o un
    // ticket PREVENTIVO (L45).
    error instanceof TicketConPendientesNoBorrableError ||
    error instanceof TicketPreventivoNoBorrableError ||
    // Cierre de una obra externa con tareas sin certificar (odd/edilicia-obra-externa, S10).
    error instanceof TicketExternoConTareasSinCertificarError
  ) {
    return new UnprocessableEntityException(error.message);
  }
  if (error instanceof SinCicloActivoError || error instanceof SecuenciaAgotadaError) {
    return new ConflictException(error.message);
  }
  // Deviación de diseño no mapeada explícitamente: 422 por defecto (nunca 500
  // silencioso para un DomainError, que por definición es un fallo esperado).
  return new UnprocessableEntityException(error.message);
}

/**
 * Lo único que este controller necesita de la respuesta HTTP para entregar
 * una descarga: poder escribir headers.
 *
 * Se declara acá en vez de importar `Response` de `express` a propósito
 * (mismo criterio que `ComprasController`, sdd/exportar-listados-csv): el
 * tipo completo traería `@types/express` como dependencia nueva, y este
 * proyecto tiene un motivo concreto para no tocar el lockfile sin necesidad
 * (el deploy aborta cuando cambia). Tipar exactamente lo que se usa deja el
 * mismo chequeo estricto sin arrastrar nada.
 */
interface RespuestaConHeaders {
  setHeader(nombre: string, valor: string): void;
}

@UseGuards(JwtAuthGuard, TenantGuard, AccionesGuard)
@Controller('tickets')
export class TicketsController {
  private readonly logger = new Logger(TicketsController.name);

  constructor(
    private readonly crearTicketUseCase: CrearTicketUseCase,
    private readonly obtenerTicketUseCase: ObtenerTicketUseCase,
    private readonly listarTicketsUseCase: ListarTicketsUseCase,
    private readonly editarTicketUseCase: EditarTicketUseCase,
    private readonly transicionarEstadoUseCase: TransicionarEstadoUseCase,
    private readonly asignarTicketUseCase: AsignarTicketUseCase,
    private readonly crearComentarioUseCase: CrearComentarioUseCase,
    private readonly listarTimelineUseCase: ListarTimelineUseCase,
    @Inject(USUARIO_MASTER_CHECKER) private readonly usuarioMasterChecker: IUsuarioMasterChecker,
    private readonly listarTecnicosAsignablesUseCase: ListarTecnicosAsignablesUseCase,
    private readonly asignarYPonerEnProcesoUseCase: AsignarYPonerEnProcesoUseCase,
    private readonly exportarTicketsUseCase: ExportarTicketsUseCase,
    private readonly obtenerCsatTicketUseCase: ObtenerCsatTicketUseCase,
    @Inject(SOLICITANTE_EXTERNO_REPOSITORY)
    private readonly solicitanteExternoRepo: ISolicitanteExternoRepository,
    @Inject(ESTADO_REPOSITORY) private readonly estadoRepo: IEstadoRepository,
    @Inject(SECTOR_REPOSITORY)
    private readonly sectorRepo: Pick<ISectorRepository, 'findNombres'>,
    private readonly alcances: CargadorAlcanceTicket,
    private readonly obtenerPermisosPorTipoUseCase: ObtenerPermisosPorTipoUseCase,
    private readonly borrarTicketUseCase: BorrarTicketUseCase,
    private readonly recuperarTicketUseCase: RecuperarTicketUseCase,
    private readonly listarAgentesFiltroUseCase: ListarAgentesFiltroTicketsUseCase,
    @Inject(BLOQUEO_TICKET_REPOSITORY)
    private readonly bloqueoRepo: Pick<IBloqueoTicketRepository, 'estaBloqueadoPorCompra'>,
    @Inject(ConsultaModalidadEditable)
    private readonly modalidadEditable: Pick<ConsultaModalidadEditable, 'esEditable'>,
  ) {}

  /**
   * Códigos de estado por `estadoId` (el catálogo es fijo y chico): el estado SLA derivado se
   * calcula con el código (`ESTADOS_RELOJ_CORRE`), y el DTO solo conoce el id.
   */
  private async codigosPorEstadoId(): Promise<Map<string, string>> {
    const estados = await this.estadoRepo.findAllActive();
    return new Map(estados.map((e) => [e.id, e.codigo]));
  }

  /**
   * Código del estado o `''` si el catálogo no lo conoce (se registra). La política del estado SLA
   * trata el código desconocido como "corriendo", nunca como resuelto.
   */
  private codigoDeEstado(codigos: Map<string, string>, estadoId: string): string {
    const codigo = codigos.get(estadoId);
    if (codigo === undefined) {
      this.logger.warn(`Estado ${estadoId} fuera del catálogo activo: SLA derivado sin código`);
      return '';
    }
    return codigo;
  }

  /**
   * Resuelve batch (sin N+1) los nombres de `solicitanteId`/`asignadoId` de
   * un lote de tickets y devuelve la proyección `NombresResueltos` de CADA
   * ticket, indexada por `ticket.id` (sdd/beta-frontend item 2). También el
   * nombre del sector (odd/ubicacion-sector-ticket), con una sola consulta.
   */
  private async resolverNombresPorTicket(
    tickets: Pick<
      TicketResponseDto,
      'id' | 'solicitanteId' | 'solicitanteExternoId' | 'asignadoId' | 'sectorId'
    >[],
  ): Promise<Map<string, NombresResueltos>> {
    const idsUsuarios = new Set<string>();
    const idsExternos = new Set<string>();
    const idsSectores = new Set<string>();
    for (const t of tickets) {
      if (t.sectorId) {
        idsSectores.add(t.sectorId);
      }
      if (t.solicitanteId) {
        idsUsuarios.add(t.solicitanteId);
      }
      if (t.solicitanteExternoId) {
        idsExternos.add(t.solicitanteExternoId);
      }
      if (t.asignadoId) {
        idsUsuarios.add(t.asignadoId);
      }
    }
    const [nombresPorUsuario, nombresExternos, nombresSectores] = await Promise.all([
      this.usuarioMasterChecker.resolverNombres([...idsUsuarios]),
      this.solicitanteExternoRepo.findNombres([...idsExternos]),
      this.sectorRepo.findNombres([...idsSectores]),
    ]);

    const porTicket = new Map<string, NombresResueltos>();
    for (const t of tickets) {
      const nombreExterno = t.solicitanteExternoId
        ? nombresExternos.get(t.solicitanteExternoId)
        : undefined;
      const nombreSector = t.sectorId ? nombresSectores.get(t.sectorId) : undefined;
      porTicket.set(t.id, {
        solicitante: t.solicitanteId ? nombresPorUsuario.get(t.solicitanteId) : undefined,
        solicitanteExterno: nombreExterno === undefined ? undefined : { nombre: nombreExterno },
        asignado: t.asignadoId ? nombresPorUsuario.get(t.asignadoId) : undefined,
        sector: nombreSector === undefined ? undefined : { nombre: nombreSector },
      });
    }
    return porTicket;
  }

  /** `toTicketResponseDto` con el código de estado resuelto del catálogo. */
  private async aDto(
    ticket: Parameters<typeof toTicketResponseDto>[0],
    nombres: NombresResueltos | undefined,
    csat?: { puntaje: number; comentario: string | null } | null,
    solicitanteTelefono?: string | null,
  ): Promise<TicketResponseDto> {
    const codigos = await this.codigosPorEstadoId();
    return toTicketResponseDto(
      ticket,
      nombres,
      csat,
      solicitanteTelefono,
      this.codigoDeEstado(codigos, ticket.estadoId),
    );
  }

  /**
   * POST /tickets
   * Crea un ticket nuevo. `solicitanteId`/`autorId` = JWT.sub (T4); el
   * `clienteId` del checker cross-DB es el `cliente_id` del JWT. `anio` lo
   * resuelve el servidor (año en curso), nunca el cliente HTTP.
   * @throws 403 sin `ALTAS` sobre el tipo elegido (odd/permisos-por-tipo-ticket, D5 c)
   * @throws 422 tipoId/prioridadId/ticketReferenciaId/sectorId inválidos, tipo sin alta manual
   *   (PREVENTIVO o de un módulo sin alta de tipo), o solicitante inválido
   * @throws 409 sin ciclo activo, o secuencia agotada
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateTicketDto,
  ): Promise<TicketResponseDto> {
    const result = await this.crearTicketUseCase.execute({
      titulo: dto.titulo,
      descripcion: dto.descripcion ?? null,
      tipoId: dto.tipoId,
      prioridadId: dto.prioridadId,
      ticketReferenciaId: dto.ticketReferenciaId ?? null,
      ubicacion: dto.ubicacion ?? null,
      sectorId: dto.sectorId ?? null,
      modalidad: dto.modalidad,
      solicitanteId: user.sub,
      clienteId: user.cliente_id as string,
      autorId: user.sub,
      anio: new Date().getFullYear(),
      // Alta manual (odd/ticket-unificado, S6): cualquier tipo con `ALTAS`, salvo PREVENTIVO.
      altaManual: true,
      alcance: await this.alcances.cargar(user),
    });

    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    const ticket = result.getValue();
    const nombres = (await this.resolverNombresPorTicket([ticket])).get(ticket.id);
    return this.aDto(ticket, nombres);
  }

  /**
   * GET /tickets
   * Lista tickets del tenant con filtros combinables + paginación (T7). El
   * alcance sale de los permisos por tipo del actor (odd/permisos-por-tipo-ticket,
   * D5 e): solo los tipos con `LECTURA`, todas sus filas con `VER_TODOS` y si no
   * la regla de fila. Sin ningún tipo con `LECTURA`, la lista llega vacía (200).
   * `?borrados=true` trae solo los borrados (S8), con `borradoEn`. `?busqueda=` mira título y
   * descripción; con `?comentarios=true`, también los comentarios de la actividad.
   * @throws 403 `?borrados=true` pedido por quien no es ADMINISTRADOR ni ROOT
   */
  @Get()
  async findAll(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListTicketsQueryDto,
  ): Promise<ListTicketsResponseDto> {
    const result = await this.listarTicketsUseCase.execute({
      alcance: await this.alcances.cargar(user),
      pagina: query.pagina,
      porPagina: query.porPagina,
      filtros: {
        estadoId: query.estado,
        tiposIds: query.tipo ? [query.tipo] : undefined,
        prioridadId: query.prioridad,
        asignadoId: query.asignado,
        cicloId: query.ciclo,
        fechaDesde: instanteDesde(query.fechaDesde),
        fechaHasta: instanteHasta(query.fechaHasta),
        busqueda: query.busqueda,
        busquedaEnComentarios: query.comentarios,
        borrados: query.borrados,
      },
    });

    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    const { items, total, pagina, porPagina } = result.getValue();
    const nombresPorTicket = await this.resolverNombresPorTicket(items);
    const codigos = await this.codigosPorEstadoId();
    return {
      items: items.map((t) =>
        toTicketResponseDto(
          t,
          nombresPorTicket.get(t.id),
          undefined,
          undefined,
          this.codigoDeEstado(codigos, t.estadoId),
        ),
      ),
      total,
      pagina,
      porPagina,
    };
  }

  /**
   * GET /tickets/export
   * Exporta a CSV el listado completo que producen los filtros recibidos
   * (sdd/exportar-listados-csv) — NO la página visible.
   *
   * **Va declarada ANTES de `GET /tickets/:id`, y el orden es funcional, no
   * de estilo** (design D6): Nest resuelve las rutas en el orden en que se
   * registran, y `:id` es un comodín que también matchea la palabra
   * `export`. Declarada después, esta ruta sería inalcanzable y el pedido
   * caería en `ObtenerTicketUseCase` con `id="export"`, devolviendo un 404
   * desconcertante.
   *
   * El alcance por tipo y por fila se resuelve DENTRO de `ExportarTicketsUseCase`
   * al componer `ListarTicketsUseCase` — igual que `findAll`, nunca se amplía por
   * exportar en vez de listar.
   *
   * @throws 422 la exportación supera el tope de filas (hay que acotar filtros)
   */
  @Get('export')
  async exportar(
    @CurrentUser() user: JwtPayload,
    @Query() query: ExportarTicketsQueryDto,
    @Res({ passthrough: true }) res: RespuestaConHeaders,
    @Query('formato', ParseFormatoExportPipe) formato: FormatoExport = 'csv',
  ): Promise<string | StreamableFile> {
    const result = await this.exportarTicketsUseCase.execute(
      {
        alcance: await this.alcances.cargar(user),
        filtros: {
          estadoId: query.estado,
          tiposIds: query.tipo ? [query.tipo] : undefined,
          prioridadId: query.prioridad,
          asignadoId: query.asignado,
          cicloId: query.ciclo,
          fechaDesde: instanteDesde(query.fechaDesde),
          fechaHasta: instanteHasta(query.fechaHasta),
          busqueda: query.busqueda,
          busquedaEnComentarios: query.comentarios,
        },
      },
      formato,
    );

    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    return entregarExport(res, formato, result.getValue());
  }

  /**
   * GET /tickets/permisos-por-tipo
   * Acciones por tipo de la sesión, para que el frontend oculte botones y arme sus selectores
   * (odd/permisos-por-tipo-ticket, S6). Es comodidad de UI: cada operación la vuelve a decidir el
   * caso de uso. Va declarada ANTES de `GET /tickets/:id` por el mismo motivo que `export`.
   */
  @Get('permisos-por-tipo')
  async permisosPorTipo(@CurrentUser() user: JwtPayload): Promise<PermisosPorTipoSesion> {
    return this.obtenerPermisosPorTipoUseCase.execute(await this.alcances.cargar(user));
  }

  /**
   * GET /tickets/agentes
   * Opciones del filtro "Asignado" del listado: los agentes (TECNICO o COLABORADOR) con `LECTURA`
   * sobre alguno de los tipos que el actor ve, o solo sobre `?tipo=` si viene. Va declarada ANTES
   * de `GET /tickets/:id` por el mismo motivo que `export`.
   * @throws 403 sin `ASIGNAR` sobre algún tipo ni `VER_TODOS` sobre un tipo de Tickets, Compras o
   *             Equipos (la regla de `GET /usuarios`)
   */
  @Get('agentes')
  async agentes(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListarAgentesQueryDto,
  ): Promise<TecnicoAsignable[]> {
    const result = await this.listarAgentesFiltroUseCase.execute({
      clienteId: user.cliente_id as string,
      tipoId: query.tipo,
      ...(await this.alcances.cargar(user)),
    });

    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    return result.getValue();
  }

  /**
   * GET /tickets/:id
   * Consulta un ticket. Exige `LECTURA` sobre su tipo y, sin `VER_TODOS` sobre
   * ese tipo, ser el solicitante, el responsable o el técnico de una tarea
   * activa — caso contrario 404 (no revela existencia, T6;
   * odd/permisos-por-tipo-ticket, D5 b).
   *
   * `csatPuntaje`/`csatComentario` viajan SOLO si el actor tiene
   * `CSAT:LECTURA` (WU9.2, ADR-C5) Y, si es TECNICO, el ticket le está
   * asignado ACTUALMENTE (mismo límite conocido que el KPI del dashboard,
   * ADR-C8) — gateo dentro del payload, sin tocar el decorador de la ruta.
   *
   * `bloqueada` (odd/ticket-unificado, S5, L19, L22) viaja a todo el que ve el ticket, sin
   * `COMPRAS:LECTURA`: es el mismo criterio que frena sus tareas, y no nombra ninguna compra. Se
   * consulta después de la visibilidad, así un 404 no revela nada.
   *
   * `modalidadEditable` (odd/edilicia-obra-externa, S1) sigue el mismo criterio: lo decide el
   * backend con la misma consulta que la edición, porque la pantalla no siempre ve las compras.
   */
  @Get(':id')
  async findOne(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<TicketResponseDto> {
    const result = await this.obtenerTicketUseCase.execute({
      ticketId: id,
      ...(await this.alcances.cargar(user)),
    });

    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    const ticket = result.getValue();
    const [nombres, csat, bloqueada, modalidadEditable] = await Promise.all([
      this.resolverNombresPorTicket([ticket]).then((porTicket) => porTicket.get(ticket.id)),
      this.obtenerCsatTicketUseCase.execute({
        ticketId: ticket.id,
        asignadoId: ticket.asignadoId,
        actorId: user.sub,
        actorRol: user.rol,
        tieneCsatLectura: puedeEjecutar(user, ACCION_CSAT_LECTURA),
      }),
      this.bloqueoRepo.estaBloqueadoPorCompra(ticket.id),
      this.modalidadEditable.esEditable(ticket.id),
    ]);
    // El teléfono del externo viaja solo en el detalle (nunca en el listado).
    const externo = ticket.solicitanteExternoId
      ? await this.solicitanteExternoRepo.findById(ticket.solicitanteExternoId)
      : null;
    return {
      ...(await this.aDto(ticket, nombres, csat, externo?.telefono ?? null)),
      bloqueada,
      modalidadEditable,
    };
  }

  /**
   * PATCH /tickets/:id
   * Edita titulo/descripcion/prioridadId/ubicacion/sectorId. El `estado` NUNCA se cambia por
   * esta vía (T9, endpoint dedicado en PR7). Regla de bloqueo por estado: una
   * vez que el ticket entra EN_PROCESO (o posterior), SOLO ROOT
   * (`is_global_admin`) puede editar; en NUEVO/ASIGNADO edita quien tenga
   * `MODIFICACION` sobre el tipo del ticket.
   * @throws 403 sin `MODIFICACION` sobre el tipo del ticket, o ticket EN_PROCESO+
   *             editado por un no-ROOT (`TicketBloqueadoParaEdicionError`)
   * @throws 404 ticket inexistente/otro tenant, o que el actor no ve (`LECTURA` sobre el tipo o fila)
   * @throws 422 prioridadId o sectorId inexistente en el catálogo, o ticket RESUELTO/CERRADO/CANCELADO
   *             editado por quien no es ADMINISTRADOR ni ROOT (`TicketSoloComentariosError`)
   */
  @Patch(':id')
  async update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: EditTicketDto,
  ): Promise<TicketResponseDto> {
    const result = await this.editarTicketUseCase.execute({
      ticketId: id,
      titulo: dto.titulo,
      descripcion: dto.descripcion,
      prioridadId: dto.prioridadId,
      ubicacion: dto.ubicacion,
      sectorId: dto.sectorId,
      modalidad: dto.modalidad,
      // ROOT edita SIEMPRE, incluso con el ticket EN_PROCESO o posterior.
      actorEsRoot: user.is_global_admin,
      ...(await this.alcances.cargar(user)),
    });

    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    const ticketEditado = result.getValue();
    const nombresEditado = (await this.resolverNombresPorTicket([ticketEditado])).get(
      ticketEditado.id,
    );
    return this.aDto(ticketEditado, nombresEditado);
  }

  /**
   * DELETE /tickets/:id
   * Borrado lógico (odd/permisos-por-tipo-ticket, S8): el ticket deja de aparecer en listados,
   * detalle, exportaciones y métricas, y queda en la base con su estado, adjuntos, comentarios e
   * historial. El borrado queda en el historial con autor y fecha.
   * @throws 403 sin `BORRADO` sobre el tipo del ticket
   * @throws 404 ticket inexistente, ya borrado, o que el actor no ve (`LECTURA` sobre el tipo o fila)
   * @throws 422 el ticket tiene tareas pendientes o compras vinculadas (el mensaje dice cuáles)
   */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async borrar(@CurrentUser() user: JwtPayload, @Param('id') id: string): Promise<void> {
    const result = await this.borrarTicketUseCase.execute({
      ticketId: id,
      ...(await this.alcances.cargar(user)),
    });
    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
  }

  /**
   * POST /tickets/:id/recuperar
   * Deshace el borrado lógico (odd/permisos-por-tipo-ticket, S8): el ticket vuelve con el estado
   * que tenía, y la recuperación queda en el historial con autor y fecha.
   * @throws 403 el actor no es ADMINISTRADOR ni ROOT
   * @throws 404 ticket inexistente o que no está borrado
   */
  @Post(':id/recuperar')
  @HttpCode(HttpStatus.OK)
  async recuperar(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<TicketResponseDto> {
    const result = await this.recuperarTicketUseCase.execute({
      ticketId: id,
      ...(await this.alcances.cargar(user)),
    });
    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    const ticket = result.getValue();
    const nombres = (await this.resolverNombresPorTicket([ticket])).get(ticket.id);
    return this.aDto(ticket, nombres);
  }

  /**
   * PATCH /tickets/:id/estado
   * Transiciona el estado del ticket (T9, T10, T12, T13). Exige
   * `TRANSICIONAR` sobre el tipo del ticket (403 sin ella). El evento `TicketEstadoCambiado` se emite
   * internamente en el use case cuando el destino es notificable.
   *
   * Salto correctivo: ROOT (`is_global_admin`) y ADMINISTRADOR del cliente
   * pueden ADEMÁS mover el ticket a cualquier estado NO terminal salteando el
   * grafo (volver atrás/corregir, incluso reabrir desde CERRADO/CANCELADO).
   * Para LLEGAR a un estado terminal se usan los arcos normales.
   * @throws 403 sin `TRANSICIONAR` sobre el tipo del ticket
   * @throws 404 ticket inexistente/otro tenant, o que el actor no ve (`LECTURA` sobre el tipo o fila)
   * @throws 422 `nuevoEstadoCodigo` inexistente en el catálogo, transición
   *             inválida (arco no válido y sin salto correctivo aplicable), o
   *             quien no es ADMINISTRADOR ni ROOT intenta cualquier cambio de
   *             estado con el ticket en RESUELTO/CERRADO/CANCELADO, también
   *             RESUELTO→CERRADO (`TicketSoloComentariosError`,
   *             odd/cerrado-solo-comentarios L14)
   */
  @Patch(':id/estado')
  async transicionarEstado(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: TransitionTicketStateDto,
  ): Promise<TicketResponseDto> {
    const result = await this.transicionarEstadoUseCase.execute({
      ticketId: id,
      nuevoEstadoCodigo: dto.nuevoEstadoCodigo,
      autorId: user.sub,
      // Salto correctivo: ROOT (flag ortogonal) o ADMINISTRADOR del cliente
      // pueden mover el ticket a cualquier estado NO terminal salteando el grafo.
      actorEsCorrector: user.is_global_admin || user.rol === 'ADMINISTRADOR',
      alcance: await this.alcances.cargar(user),
    });

    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    const ticketTransicionado = result.getValue();
    const nombresTransicionado = (await this.resolverNombresPorTicket([ticketTransicionado])).get(
      ticketTransicionado.id,
    );
    return this.aDto(ticketTransicionado, nombresTransicionado);
  }

  /**
   * PATCH /tickets/:id/asignar
   * Asignación manual de un responsable (T14, T15). `asignadoId` puede ser
   * el propio actor ("tomar" el ticket) o un tercero — ambos son
   * asignación MANUAL. Un ticket nacido por regla de tipo se reasigna igual que
   * cualquier otro. Un ticket NUEVO pasa a ASIGNADO; uno CERRADO/CANCELADO no se
   * reasigna. Requiere `ASIGNAR` sobre el tipo del ticket. El `asignadoId` debe existir/estar activo en el
   * tenant (cross-DB) y ser TECNICO o COLABORADOR con `LECTURA` sobre el `tipoId` del ticket
   * (el mismo universo de `GET /tickets/:id/asignables`), salvo que ya sea el responsable —
   * la elegibilidad es ortogonal al permiso del actor (T15).
   * @throws 403 sin `ASIGNAR` sobre el tipo del ticket
   * @throws 404 ticket inexistente/otro tenant, o que el actor no ve (`LECTURA` sobre el tipo o fila)
   * @throws 422 asignado inválido (`AsignadoInvalidoError`) o no elegible (`AsignadoNoElegibleError`),
   *             ticket CERRADO/CANCELADO (`TicketCerradoNoReasignableError`), o RESUELTO
   *             con un actor que no es ADMINISTRADOR ni ROOT (`TicketSoloComentariosError`)
   */
  @Patch(':id/asignar')
  async asignar(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AsignarTicketDto,
  ): Promise<TicketResponseDto> {
    const result = await this.asignarTicketUseCase.execute({
      ticketId: id,
      asignadoId: dto.asignadoId,
      clienteId: user.cliente_id as string,
      autorId: user.sub,
      ...(await this.alcances.cargar(user)),
    });

    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    const ticketAsignado = result.getValue();
    const nombresAsignado = (await this.resolverNombresPorTicket([ticketAsignado])).get(
      ticketAsignado.id,
    );
    return this.aDto(ticketAsignado, nombresAsignado);
  }

  /**
   * GET /tickets/:id/asignables
   * Lista los AGENTES elegibles para atender el ticket (combo del control
   * unificado "Asignar y poner en proceso"): usuarios activos con membresía
   * TECNICO o COLABORADOR (ambos cumplen funciones de técnico) con `LECTURA`
   * sobre el tipo del ticket (`ElegibilidadAsignado.listarAgentesDeTipo`).
   * Requiere `ASIGNAR` sobre el tipo del ticket. `clienteId` = `cliente_id` del JWT.
   * @throws 403 sin `ASIGNAR` sobre el tipo del ticket
   * @throws 404 ticket inexistente/otro tenant, o que el actor no ve (`LECTURA` sobre el tipo o fila)
   */
  @Get(':id/asignables')
  async asignables(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<TecnicoAsignable[]> {
    const result = await this.listarTecnicosAsignablesUseCase.execute({
      ticketId: id,
      clienteId: user.cliente_id as string,
      ...(await this.alcances.cargar(user)),
    });

    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    return result.getValue();
  }

  /**
   * PATCH /tickets/:id/asignar-en-proceso
   * Asigna un técnico Y avanza el ticket hasta EN_PROCESO en una sola acción
   * atómica (rediseño de la asignación). Recorre los arcos válidos desde el
   * estado actual (NUEVO→ASIGNADO→EN_PROCESO). Requiere `ASIGNAR` y
   * `TRANSICIONAR` sobre el tipo del ticket. `asignadoId` en el body;
   * `clienteId`/`autorId` del JWT.
   * @throws 403 sin `ASIGNAR` o `TRANSICIONAR` sobre el tipo del ticket
   * @throws 404 ticket inexistente/otro tenant, o que el actor no ve (`LECTURA` sobre el tipo o fila)
   * @throws 422 asignado inválido/no elegible, ticket CERRADO/CANCELADO
   *             (`TicketCerradoNoReasignableError`), RESUELTO con un actor que
   *             no es administrador (`TicketSoloComentariosError`), o el estado
   *             actual no puede llegar a EN_PROCESO (RESUELTO)
   */
  @Patch(':id/asignar-en-proceso')
  async asignarEnProceso(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AsignarTicketDto,
  ): Promise<TicketResponseDto> {
    const result = await this.asignarYPonerEnProcesoUseCase.execute({
      ticketId: id,
      asignadoId: dto.asignadoId,
      autorId: user.sub,
      clienteId: user.cliente_id as string,
      ...(await this.alcances.cargar(user)),
    });

    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    const ticketEnProceso = result.getValue();
    const nombresEnProceso = (await this.resolverNombresPorTicket([ticketEnProceso])).get(
      ticketEnProceso.id,
    );
    return this.aDto(ticketEnProceso, nombresEnProceso);
  }

  /**
   * POST /tickets/:id/comentarios
   * Crea un comentario público o interno en el timeline del ticket (T16,
   * T17). Exige `COMENTAR` sobre el tipo del ticket y, si `esInterno=true`
   * (T17), además `OBSERVAR` sobre ese tipo (odd/permisos-por-tipo-ticket,
   * D5 c). Lo decide el caso de uso, que conoce el tipo del ticket.
   * @throws 403 sin `COMENTAR` (o sin `OBSERVAR`, si es interno) sobre el tipo del ticket
   * @throws 404 ticket inexistente/otro tenant, o que el actor no ve (`LECTURA` sobre el tipo o fila)
   * Se acepta en cualquier estado, también RESUELTO, CERRADO o CANCELADO
   * (odd/cerrado-solo-comentarios, S4).
   */
  @Post(':id/comentarios')
  @HttpCode(HttpStatus.CREATED)
  async comentar(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CreateComentarioDto,
  ): Promise<OperacionResponseDto> {
    const result = await this.crearComentarioUseCase.execute({
      ticketId: id,
      texto: dto.texto,
      autorId: user.sub,
      esInterno: dto.esInterno ?? false,
      ...(await this.alcances.cargar(user)),
    });

    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    // El autor es quien comenta: su nombre ya viene en el JWT. Consultar master acá haría que una
    // falla de esa base devuelva error con el comentario YA guardado, y el reintento lo duplicaría.
    return toOperacionResponseDto(
      result.getValue(),
      new Map([[user.sub, { nombre: user.nombre, apellido: user.apellido }]]),
    );
  }

  /**
   * GET /tickets/:id/timeline
   * Lista el timeline tipado del ticket (cambios de estado, comentarios,
   * asignaciones, adjuntos) en orden cronológico (T18). Mismo scope de
   * acceso que `GET /tickets/:id` (caso contrario 404). Sin `OBSERVAR` sobre
   * el tipo del ticket excluye las operaciones `es_interno=true` del
   * resultado — NUNCA visibles al solicitante/USUARIO.
   */
  @Get(':id/timeline')
  async timeline(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<OperacionResponseDto[]> {
    const result = await this.listarTimelineUseCase.execute({
      ticketId: id,
      ...(await this.alcances.cargar(user)),
    });

    if (result.isFail()) {
      throw toHttpException(result.getError());
    }
    const operaciones = result.getValue();
    const nombres = await this.nombresDeAutores(operaciones);
    return operaciones.map((operacion) => toOperacionResponseDto(operacion, nombres));
  }

  /**
   * Nombres de los autores del timeline en un solo lote (sin N+1, odd/autor-y-filtro-fechas S1).
   *
   * El nombre es un dato accesorio de la entrada: si master no responde, el timeline se muestra
   * igual, sin nombres (la pantalla dice «por Usuario»), en vez de dejar al usuario sin el
   * historial del ticket. La falla queda en el log con el ticket, no se descarta.
   *
   * @param operaciones Entradas del timeline.
   * @returns Nombres por id de usuario; vacío si master falló.
   */
  private async nombresDeAutores(
    operaciones: readonly OperacionTicketEntity[],
  ): Promise<ReadonlyMap<string, { nombre: string; apellido: string }>> {
    try {
      return await this.usuarioMasterChecker.resolverNombres([
        ...new Set(operaciones.map((operacion) => operacion.autorId)),
      ]);
    } catch (error: unknown) {
      this.logger.error(
        `No se resolvieron los autores del timeline del ticket ${operaciones[0]?.ticketId ?? '?'}: se devuelve sin nombres`,
        error instanceof Error ? error.stack : String(error),
      );
      return new Map();
    }
  }
}
