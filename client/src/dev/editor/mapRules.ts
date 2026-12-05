import { MAP_ID_RE, MAP_SIZE, RESERVED_MAP_IDS } from '../../../../server/src/battlemap/core';

/** The checks of the server's map schema that the editor's forms repeat, to answer before a request. */
export const validMapId = (id: string) => MAP_ID_RE.test(id) && id.length <= 64 && !RESERVED_MAP_IDS.includes(id);
export const validMapSize = (n: number) => Number.isInteger(n) && n >= MAP_SIZE.min && n <= MAP_SIZE.max;
