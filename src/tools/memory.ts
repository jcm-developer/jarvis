import type { MemoryRow } from '../db/types';
import { EMPTY_SEARCH_NOTE, MAX_SEARCHED_ROWS, matchesQuery, parseQuery } from '../lib/text-match';
import type { ToolDefinition, ToolResult } from './types';
import { optionalString, requireString } from './types';

/**
 * @fileoverview Long-term memory (see docs/domains/memory.md). This is what separates a
 * chatbot from an assistant: the conversation history expires, this does not.
 */

/** Tool that stores a lasting fact about the user, upserted by its key. */
export const remember: ToolDefinition = {
  name: 'remember',
  description:
    'Guarda un dato duradero sobre el usuario: su trabajo, sus preferencias, ' +
    'cómo le gusta que le respondas. Las personas de su entorno no van aquí: van con ' +
    'save_person. Úsala ' +
    'cuando cuente algo que convenga recordar en futuras conversaciones, sin ' +
    'que tenga que pedírtelo. No la uses para cosas puntuales o del momento.',
  parameters: {
    type: 'object',
    properties: {
      key: {
        type: 'string',
        description:
          'Identificador corto en snake_case, ej. "trabajo", "jefe", "prefiere_respuestas_cortas". ' +
          'Reutiliza la misma clave para actualizar un dato existente.',
      },
      value: { type: 'string', description: 'El dato, en una frase.' },
    },
    required: ['key', 'value'],
  },
  mutates: true,
  requiresConfirmation: false,
  confirmationPrompt: async (args) => {
    const value = optionalString(args, 'value', 500);
    return value ? `¿Me guardo que ${value}?` : '¿Me guardo ese dato sobre ti?';
  },
  handler: async (args, ctx): Promise<ToolResult> => {
    const key = requireString(args, 'key', 80)
      .toLowerCase()
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_]/g, '');

    if (!key) {
      return { ok: false, error: 'La clave debe contener letras o números.' };
    }

    const memory = await ctx.db.upsert<MemoryRow>(
      'memories',
      {
        user_id: ctx.userId,
        key,
        value: requireString(args, 'value', 500),
        updated_at: new Date().toISOString(),
      },
      'user_id,key',
    );

    return { ok: true, data: { key: memory.key, value: memory.value } };
  },
};

/** Tool that searches the stored memories for something not already in the context. */
export const recall: ToolDefinition = {
  name: 'recall',
  description:
    'Busca en lo que recuerdas sobre el usuario. Las memorias más relevantes ya ' +
    'te llegan en el contexto, así que solo la necesitas para buscar algo concreto ' +
    'que no esté ahí.',
  parameters: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description:
          'Palabras a buscar en las claves y los valores; no hace falta que coincidan ' +
          'exactas. Varias alternativas separadas por comas: "hermana, familia".',
      },
    },
    required: ['query'],
  },
  mutates: false,
  requiresConfirmation: false,
  handler: async (args, ctx): Promise<ToolResult> => {
    const query = requireString(args, 'query', 200);
    const alternatives = parseQuery(query);
    if (alternatives.length === 0) {
      return { ok: false, error: `"${query}" no tiene ninguna palabra que buscar.` };
    }

    // Read whole and matched here (lib/text-match.ts): a few dozen rows. At the volume
    // where that stops being true this calls for pgvector, not for ilike again.
    const rows = await ctx.db.select<MemoryRow>('memories', {
      filters: { user_id: `eq.${ctx.userId}` },
      order: 'updated_at.desc',
      limit: MAX_SEARCHED_ROWS,
    });
    const memories = rows
      .filter((memory) => matchesQuery(alternatives, `${memory.key} ${memory.value}`))
      .slice(0, 10);

    return {
      ok: true,
      data: {
        count: memories.length,
        memories: memories.map((memory) => ({ key: memory.key, value: memory.value })),
        ...(memories.length === 0 ? { note: EMPTY_SEARCH_NOTE } : {}),
      },
    };
  },
};

/**
 * Loads the memories injected into every conversation's context, without spending a tool
 * call.
 *
 * @param db - The database client.
 * @param userId - The user whose memories to load.
 * @param [limit=30] - The most memories to inject.
 * @return The memories, most recently updated first.
 */
export async function loadMemories(
  db: import('../db/client').Db,
  userId: string,
  limit = 30,
): Promise<MemoryRow[]> {
  return db.select<MemoryRow>('memories', {
    filters: { user_id: `eq.${userId}` },
    order: 'updated_at.desc',
    limit,
  });
}
