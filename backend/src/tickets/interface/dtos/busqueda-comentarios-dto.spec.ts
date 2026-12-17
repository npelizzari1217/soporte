/**
 * [UNIT] Borde de entrada de «Buscar en comentarios» (`?comentarios=`) en el listado y la
 * exportación de tickets. Igual que `?borrados=`, solo el texto `"true"` lo enciende: cualquier
 * otro valor deja la búsqueda en título y descripción, que es el comportamiento por defecto.
 */
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ExportarTicketsQueryDto, ListTicketsQueryDto } from './ticket.dto';

describe('?comentarios= en los DTO de query de tickets', () => {
  it.each([
    ['ListTicketsQueryDto', ListTicketsQueryDto],
    ['ExportarTicketsQueryDto', ExportarTicketsQueryDto],
  ])(
    '%s: solo "true" es verdadero; otro valor es falso y ausente queda ausente',
    async (_, cls) => {
      const leer = (query: object): ListTicketsQueryDto | ExportarTicketsQueryDto =>
        plainToInstance(cls, query);

      expect(leer({ comentarios: 'true' }).comentarios).toBe(true);
      expect(leer({ comentarios: 'false' }).comentarios).toBe(false);
      expect(leer({ comentarios: '1' }).comentarios).toBe(false);
      expect(leer({}).comentarios).toBeUndefined();
      expect(await validate(leer({ comentarios: 'false' }))).toEqual([]);
    },
  );
});
