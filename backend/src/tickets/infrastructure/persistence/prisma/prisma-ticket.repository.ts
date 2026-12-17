/**
 * PrismaTicketRepository — implementación del puerto ITicketRepository.
 *
 * Reglas:
 * - Obtiene el cliente Prisma del tenant activo vía TenantContext.getClient().
 *   NUNCA recibe PrismaService ni llama a PrismaService directamente.
 * - Mapea Prisma rows ↔ TicketEntity vía TicketMapper.
 * - save() es un upsert por id (INSERT si nuevo, UPDATE si existe); nunca
 *   pisa `createdAt` en el UPDATE.
 * - delete() es soft delete: setea deleted_at = now(). borrarSiActivo() y
 *   recuperarSiBorrado() son sus versiones condicionadas (S8 de
 *   odd/permisos-por-tipo-ticket): solo tocan deleted_at/updated_at.
 * - findLastSecuencia() (ADR-5): parsea la secuencia del campo `numero`
 *   (formato `{PREFIJO}-{AÑO}-{SEQ5}`) para el (tipoId, año) dados, bajo un
 *   advisory lock transaccional de Postgres (`pg_advisory_xact_lock`)
 *   scopeado a `tipoId:año`. Ver JSDoc del método para el detalle de la
 *   decisión de concurrencia (desvía la sugerencia literal de "FOR UPDATE"
 *   del design — ver deviación documentada en apply-progress).
 *
 * Tarea: T5.1, T5.2, T5.3
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '.prisma/tenant';
import { TenantContext } from '../../../../shared/tenancy/tenant-context';
import { TenantPrismaClient } from '../../../../shared/infrastructure/persistence/prisma-clients';
import {
  AlcanceListadoTickets,
  ITicketRepository,
  TicketFiltros,
} from '../../../domain/ports/i-ticket.repository';
import { TicketEntity } from '../../../domain/entities/ticket.entity';
import { TicketMapper } from './ticket.mapper';
import { whereAlcanceListado, whereVisiblePara } from './alcance-listado.prisma';

/**
 * Ramas del `OR` de búsqueda que miran los comentarios de la actividad (operaciones `COMENTARIO`
 * no borradas). Sin alcance (ROOT/ADMINISTRADOR) cuentan todos; con alcance, los públicos siempre
 * y los internos solo en tickets de un tipo de `tiposObservar`.
 *
 * @param palabra Palabra a buscar (ILIKE).
 * @param alcance Alcance del actor, o `undefined` sin restricción.
 * @returns Condiciones a sumar al `OR` de la palabra.
 */
function whereComentarioContiene(
  palabra: string,
  alcance: AlcanceListadoTickets | undefined,
): Prisma.TicketWhereInput[] {
  const comentario = (esInterno?: boolean): Prisma.TicketWhereInput => ({
    operaciones: {
      some: {
        deletedAt: null,
        tipoOperacion: { codigo: 'COMENTARIO' },
        descripcion: { contains: palabra, mode: 'insensitive' },
        ...(esInterno !== undefined && { esInterno }),
      },
    },
  });
  if (alcance === undefined) return [comentario()];
  const tiposObservar = alcance.tiposObservar ?? [];
  const ramas = [comentario(false)];
  if (tiposObservar.length > 0) {
    ramas.push({ AND: [{ tipoId: { in: [...tiposObservar] } }, comentario(true)] });
  }
  return ramas;
}

@Injectable()
export class PrismaTicketRepository implements ITicketRepository {
  constructor(private readonly tenantContext: TenantContext) {}

  /** Retorna el cliente Prisma del tenant activo. Lanza si no hay TenantContext activo. */
  private get client(): InstanceType<typeof TenantPrismaClient> {
    return this.tenantContext.getClient() as InstanceType<typeof TenantPrismaClient>;
  }

  async findById(id: string): Promise<TicketEntity | null> {
    const row = await this.client.ticket.findUnique({ where: { id } });
    return row ? TicketMapper.toDomain(row) : null;
  }

  /**
   * UN solo `findMany` acotado por los ids del lote + armado del Map.
   *
   * Sin `deletedAt: null` a propósito: `findById` también devuelve los
   * soft-deleted, y la versión por lote no puede filtrar distinto o cambiar
   * una por otra alteraría el resultado del consumidor en silencio.
   */
  async findByIds(ids: string[]): Promise<Map<string, TicketEntity>> {
    // Cortar acá y no delegar en Prisma: un `IN ()` vacío es una ida a la base
    // cuyo resultado ya conocemos.
    if (ids.length === 0) {
      return new Map();
    }

    const rows = await this.client.ticket.findMany({ where: { id: { in: ids } } });
    return new Map(rows.map((row) => [row.id, TicketMapper.toDomain(row)]));
  }

  async findByNumero(numero: string): Promise<TicketEntity | null> {
    const row = await this.client.ticket.findUnique({ where: { numero } });
    return row ? TicketMapper.toDomain(row) : null;
  }

  /**
   * Retorna la última secuencia LOCAL (tenant+tipo+año) usada en `numero`
   * (formato `{PREFIJO}-{AÑO}-{SEQ5}`). 0 si no hay tickets previos.
   *
   * Concurrencia (ADR-5): ANTES de leer, adquiere un advisory lock
   * transaccional de Postgres (`pg_advisory_xact_lock(hashtext(...))`)
   * scopeado a `tipoId:año`. A diferencia de `SELECT ... FOR UPDATE`
   * (sugerido en el design), un `FOR UPDATE` sobre un `MAX()` agregado no
   * es válido en Postgres, y bloquear la última fila existente NO protege
   * la creación del PRIMER ticket del año (no hay fila previa que lockear
   * — condición de carrera real en el caso "primer ticket del tipo/año").
   * El advisory lock serializa TODA la sección crítica (lectura de
   * secuencia + INSERT del ticket) para el mismo (tipoId, año), incluso
   * cuando aún no existe ninguna fila — garantía más fuerte que el bounded
   * retry alternativo del ADR. El lock se libera automáticamente al
   * cerrar la transacción (commit o rollback) — NUNCA hay que liberarlo
   * manualmente.
   *
   * CRÍTICO: esta protección solo aplica si `findLastSecuencia()` y el
   * `save()` subsiguiente del ticket corren DENTRO de la MISMA transacción
   * (`ITenantTransactionRunner.run(...)`, como hará `CrearTicketUseCase`
   * en PR6). Invocado fuera de una transacción explícita, Postgres abre
   * una transacción implícita de una sola sentencia: el lock se adquiere y
   * libera de inmediato, sin efecto de serialización (inofensivo para
   * lecturas simples, pero sin la garantía de concurrencia).
   */
  async findLastSecuencia(tipoId: string, anio: number): Promise<number> {
    const lockKey = `ticket-numero:${tipoId}:${anio}`;
    await this.client.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

    const rows = await this.client.$queryRaw<Array<{ numero: string }>>`
      SELECT numero FROM tickets
      WHERE tipo_id = ${tipoId}::uuid AND numero LIKE ${`%-${anio}-%`}
      ORDER BY numero DESC
      LIMIT 1
    `;

    if (rows.length === 0) {
      return 0;
    }

    const partes = rows[0].numero.split('-');
    return parseInt(partes[partes.length - 1], 10) || 0;
  }

  /**
   * Construye la cláusula `where` combinable (AND) a partir de los filtros
   * de T7. Compartida por `findAll` y `count` — el total de paginación
   * (`count`) DEBE reflejar exactamente los mismos filtros que la página
   * (`findAll`), ignorando `limit`/`offset` (esos son de paginación, no de
   * filtrado). `busqueda` (B1, PR-B) se parte en palabras por espacios: cada
   * palabra exige un ILIKE en `titulo` o `descripcion` —y, solo con
   * `busquedaEnComentarios: true`, también en un comentario de la actividad—,
   * y las palabras se combinan en AND entre sí y con el resto de los filtros.
   * Un comentario interno solo cuenta sobre los tipos con `OBSERVAR`
   * (`alcance.tiposObservar`), igual que en el timeline: si no, el resultado
   * revelaría texto que el actor no puede leer.
   */
  private buildWhere(filtros?: TicketFiltros): Prisma.TicketWhereInput {
    const where: Prisma.TicketWhereInput = {
      deletedAt: filtros?.borrados === true ? { not: null } : null,
    };

    if (filtros?.estadoId) {
      where.estadoId = filtros.estadoId;
    }
    if (filtros?.tiposIds?.length) {
      where.tipoId = { in: filtros.tiposIds };
    }
    if (filtros?.prioridadId) {
      where.prioridadId = filtros.prioridadId;
    }
    if (filtros?.asignadoId) {
      where.asignadoId = filtros.asignadoId;
    }
    const and: Prisma.TicketWhereInput[] = [];
    if (filtros?.alcance) {
      and.push(whereAlcanceListado(filtros.alcance));
    }
    if (filtros?.cicloId) {
      where.cicloId = filtros.cicloId;
    }
    if (filtros?.fechaDesde || filtros?.fechaHasta) {
      where.createdAt = {
        ...(filtros.fechaDesde && { gte: filtros.fechaDesde }),
        ...(filtros.fechaHasta && { lte: filtros.fechaHasta }),
      };
    }
    const palabras = filtros?.busqueda?.split(/\s+/).filter((p) => p.length > 0) ?? [];
    for (const palabra of palabras) {
      and.push({
        OR: [
          { titulo: { contains: palabra, mode: 'insensitive' } },
          { descripcion: { contains: palabra, mode: 'insensitive' } },
          ...(filtros?.busquedaEnComentarios === true
            ? whereComentarioContiene(palabra, filtros.alcance)
            : []),
        ],
      });
    }
    if (and.length > 0) {
      where.AND = and;
    }

    return where;
  }

  /**
   * T7: filtros combinables (AND), excluye soft-deleted, orden
   * created_at DESC. `filtros.limit`/`filtros.offset` (PR6) aplican
   * paginación vía `take`/`skip`.
   */
  async findAll(filtros?: TicketFiltros): Promise<TicketEntity[]> {
    const rows = await this.client.ticket.findMany({
      where: this.buildWhere(filtros),
      orderBy: { createdAt: 'desc' },
      ...(filtros?.limit !== undefined && { take: filtros.limit }),
      ...(filtros?.offset !== undefined && { skip: filtros.offset }),
    });
    return rows.map(TicketMapper.toDomain);
  }

  /**
   * Cuenta el total de tickets que cumplen los filtros (AND), IGNORANDO
   * `limit`/`offset` — usado por `ListarTicketsUseCase` (PR6) para la
   * metadata de paginación (T7).
   */
  async count(filtros?: TicketFiltros): Promise<number> {
    return this.client.ticket.count({ where: this.buildWhere(filtros) });
  }

  /**
   * `FOR NO KEY UPDATE`, no `FOR UPDATE`: alcanza para serializar a quienes actualizan la fila y no
   * bloquea los INSERT de `operaciones_ticket` o `tareas_ticket` de otras transacciones que solo
   * referencian al ticket por FK (mismo criterio que equipos, ADR-2). El id es un uuid: un valor
   * que no lo es daría error de cast, y acá solo llegan ids de tickets ya cargados.
   */
  async bloquear(id: string): Promise<void> {
    await this.client.$executeRaw`SELECT id FROM tickets WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  }

  async esVisiblePara(ticketId: string, actorId: string): Promise<boolean> {
    const visibles = await this.client.ticket.count({
      where: { id: ticketId, ...whereVisiblePara(actorId) },
    });
    return visibles > 0;
  }

  async save(ticket: TicketEntity): Promise<void> {
    const data = TicketMapper.toPersistence(ticket);
    // createdAt se incluye en el CREATE; se excluye del UPDATE para nunca
    // pisar el timestamp de creación existente en DB.
    // slaVenceAt y vencido también salen del UPDATE: la entidad nunca los muta y los escribe el
    // módulo SLA; un save con lectura vieja no puede pisarlos (sla-reloj-activo R2).
    const {
      createdAt: _createdAt,
      slaVenceAt: _slaVenceAt,
      vencido: _vencido,
      ...updateData
    } = data;
    // Marca de meta pendiente (issue #429), siempre en la misma escritura que persiste el ticket:
    // 1. cambio de prioridad: una sola sentencia con `prioridadId <> nueva` en el WHERE, así que solo
    //    afecta la fila si la prioridad cambia de verdad y la marca va junto con el cambio;
    // 2. si no afectó nada (alta, o save sin cambio de prioridad) cae al upsert, que marca solo el alta
    //    y nunca toca la marca de un ticket existente (la baja AplicarSla y un save no debe pisarla).
    const { id, ...camposActualizables } = updateData;
    const { count } = await this.client.ticket.updateMany({
      where: { id, prioridadId: { not: data.prioridadId } },
      data: { ...camposActualizables, slaMetaPendiente: true },
    });
    if (count === 1) return;
    await this.client.ticket.upsert({
      where: { id: data.id },
      // Alta: el ticket nace "incorporado" al reloj, corriendo desde su creación (ADR-1), y con su
      // meta de SLA pendiente de aplicar hasta que `AplicarSla` la fije.
      create: { ...data, slaAcumuladoS: 0, slaCorreDesde: data.createdAt, slaMetaPendiente: true },
      update: updateData,
    });
  }

  async delete(id: string): Promise<void> {
    await this.client.ticket.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  async borrarSiActivo(id: string, ahora: Date): Promise<boolean> {
    // `updateMany` y no `update`: la condición sobre `deleted_at` va en el mismo WHERE, y una fila
    // que ya no la cumple da `count = 0` en vez de una excepción.
    const { count } = await this.client.ticket.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: ahora, updatedAt: ahora },
    });
    return count === 1;
  }

  async recuperarSiBorrado(id: string, ahora: Date): Promise<boolean> {
    const { count } = await this.client.ticket.updateMany({
      where: { id, deletedAt: { not: null } },
      data: { deletedAt: null, updatedAt: ahora },
    });
    return count === 1;
  }
}
