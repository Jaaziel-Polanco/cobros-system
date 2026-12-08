import type { SupabaseClient } from '@supabase/supabase-js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'

/** Lo que cada herramienta necesita: la sesión de Supabase del dueño y quién es. */
export interface ContextoCobros {
    sb: SupabaseClient
    usuarioId: string
}

export const LECTURA = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const
export const ESCRITURA = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const
/**
 * Escrituras con dinero o que cambian el estado de una cuenta: el cliente MCP
 * pide la aprobación del dueño antes de cada una (un mensaje de un cliente no
 * debe poder registrar un pago a través del modelo).
 */
export const ESCRITURA_SENSIBLE = { ...ESCRITURA, destructiveHint: true } as const

export function texto(valor: unknown, esError = false): CallToolResult {
    return {
        content: [{ type: 'text', text: typeof valor === 'string' ? valor : JSON.stringify(valor, null, 2) }],
        ...(esError ? { isError: true } : {}),
    }
}

/** Una lectura: lo que devuelva, en JSON; un fallo, como error de la herramienta. */
export async function leer(fn: () => Promise<unknown>): Promise<CallToolResult> {
    try {
        const r = await fn()
        return texto(r ?? 'Sin resultados.')
    } catch (e) {
        return texto(`No se pudo consultar: ${(e as Error).message}`, true)
    }
}

type ResultadoEscritura = { ok: true } & Record<string, unknown> | { ok: false; motivo: string }

const RESUMEN_MAX = 4000
const resumir = (args: unknown) => {
    const s = JSON.stringify(args ?? {})
    return s.length <= RESUMEN_MAX ? JSON.parse(s) : { resumen: s.slice(0, RESUMEN_MAX) }
}
const idsDe = (...fuentes: unknown[]) => [...new Set(fuentes.flatMap(f =>
    Object.entries((f ?? {}) as Record<string, unknown>)
        .filter(([k, v]) => /(^id$|_id$)/.test(k) && typeof v === 'string')
        .map(([, v]) => v as string)))]

/**
 * Una escritura: la ejecuta y la registra en `mcp_acciones` (también si se
 * rechazó). Si el registro falla, el cambio ya está hecho: se avisa en la
 * respuesta en vez de esconderlo.
 */
export async function escribir(
    ctx: ContextoCobros, herramienta: string, args: unknown, fn: () => Promise<ResultadoEscritura>,
): Promise<CallToolResult> {
    let r: ResultadoEscritura
    try {
        r = await fn()
    } catch (e) {
        r = { ok: false, motivo: (e as Error).message }
    }
    const { error } = await ctx.sb.from('mcp_acciones').insert({
        usuario_id: ctx.usuarioId,
        herramienta,
        argumentos: resumir(args),
        resultado: r.ok ? 'ok' : r.motivo.slice(0, 1000),
        ids: idsDe(args, r),
    })
    const aviso = error ? `\n(Aviso: no se pudo anotar en el registro de acciones: ${error.message})` : ''
    if (!r.ok) return texto(`${r.motivo}${aviso}`, true)
    return texto(aviso ? { ...r, aviso: aviso.trim() } : r)
}
