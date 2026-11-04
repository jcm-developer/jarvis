import type { MemoryRow } from '../db/types';
import { EMPTY_SEARCH_NOTE, MAX_SEARCHED_ROWS, matchesQuery, parseQuery } from '../lib/text-match';
import type { Db } from '../db/client';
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
    const key = normalizeKey(requireString(args, 'key', 80));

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

/** Tool that deletes one memory by its key, behind a confirmation button. */
export const deleteMemory: ToolDefinition = {
  name: 'delete_memory',
  description:
    'Olvida un dato que tenías guardado sobre él. Úsala cuando te diga "olvida que...", ' +
    'cuando algo ya no es así y no hay nada que lo sustituya, o cuando un dato se apuntó ' +
    'mal. Si lo que quiere es corregirlo, eso es remember con la misma clave. Necesitas la ' +
    'clave exacta: la ves en lo que sabes de él o con recall.',
  parameters: {
    type: 'object',
    properties: {
      key: { type: 'string', description: 'La clave exacta de la memoria, en snake_case.' },
    },
    required: ['key'],
  },
  mutates: true,
  requiresConfirmation: true,
  confirmationPrompt: async (args, ctx) => {
    const key = typeof args['key'] === 'string' ? normalizeKey(args['key']) : '';
    const rows = await ctx.db.select<MemoryRow>('memories', {
      columns: 'key,value',
      filters: { user_id: `eq.${ctx.userId}`, key: `eq.${key}` },
      limit: 1,
    });
    const memory = rows[0];
    return memory ? `¿Olvido que ${memory.value}?` : '¿Olvido ese dato?';
  },
  handler: async (args, ctx): Promise<ToolResult> => {
    const key = normalizeKey(requireString(args, 'key', 80));
    const deleted = await ctx.db.delete<MemoryRow>('memories', {
      user_id: `eq.${ctx.userId}`,
      key: `eq.${key}`,
    });
    if (deleted.length === 0) {
      return {
        ok: false,
        error: `No tengo ninguna memoria con la clave "${key}". Búscala con recall y usa la clave exacta.`,
      };
    }
    return { ok: true, data: { deleted: true, key } };
  },
};

/** The memories injected into a message, and whether more exist beyond them. */
export interface InjectedMemories {
  memories: MemoryRow[];
  /** True when there are more stored than `memories` holds. */
  more: boolean;
}

/**
 * Loads the memories injected into every conversation's context, without spending a tool
 * call.
 *
 * One row past the cap is read to know whether there are more: the injection keeps the
 * most recent ones, and without saying so the model took the rest as nonexistent.
 *
 * @param db - The database client.
 * @param userId - The user whose memories to load.
 * @param [limit=30] - The most memories to inject.
 * @return The memories, most recently updated first, and whether more exist.
 */
export async function loadMemories(db: Db, userId: string, limit = 30): Promise<InjectedMemories> {
  const rows = await db.select<MemoryRow>('memories', {
    filters: { user_id: `eq.${userId}` },
    order: 'updated_at.desc',
    limit: limit + 1,
  });
  return { memories: rows.slice(0, limit), more: rows.length > limit };
}

/**
 * Normalises a memory key the way `remember` stores it: snake_case, `[a-z0-9_]` only.
 *
 * @param raw - The key as the model sent it.
 * @return The stored form of the key.
 */
function normalizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_]/g, '');
}
