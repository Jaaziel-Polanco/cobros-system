/**
 * Doble de supabase-js para las pruebas del MCP (no lo importa código de
 * producción). Registra cada llamada (tabla, operación, valores, filtros) y
 * responde con lo que diga `responder`.
 */
export interface Llamada {
    tabla: string
    op: 'select' | 'insert' | 'update' | 'upsert' | 'rpc'
    valores?: unknown
    filtros: [string, ...unknown[]][]
}

export type Respuesta = { data: unknown; error: unknown; count?: number | null }
export type Responder = (l: Llamada) => Respuesta | undefined

export function crearDoble(responder: Responder = () => undefined) {
    const llamadas: Llamada[] = []

    function cadena(l: Llamada) {
        const resolver = () => responder(l) ?? { data: l.op === 'select' ? [] : null, error: null }
        const c: Record<string, unknown> = {}
        for (const m of ['eq', 'neq', 'in', 'gt', 'gte', 'lt', 'lte', 'is', 'or', 'ilike', 'order', 'limit', 'not', 'range']) {
            c[m] = (...a: unknown[]) => { l.filtros.push([m, ...a]); return c }
        }
        c.select = (...a: unknown[]) => { if (l.op !== 'select') l.filtros.push(['select', ...a]); return c }
        c.single = () => { l.filtros.push(['single']); return c }
        c.maybeSingle = () => { l.filtros.push(['maybeSingle']); return c }
        c.then = (ok: (r: Respuesta) => unknown, mal?: (e: unknown) => unknown) => Promise.resolve().then(resolver).then(ok, mal)
        return c
    }

    const sb = {
        from(tabla: string) {
            const empezar = (op: Llamada['op'], valores?: unknown) => {
                const l: Llamada = { tabla, op, valores, filtros: [] }
                llamadas.push(l)
                return cadena(l)
            }
            return {
                select: (...a: unknown[]) => { const c = empezar('select'); llamadas[llamadas.length - 1].filtros.push(['cols', ...a]); return c },
                insert: (v: unknown) => empezar('insert', v),
                update: (v: unknown) => empezar('update', v),
                upsert: (v: unknown, o?: unknown) => empezar('upsert', { v, o }),
            }
        },
        rpc(nombre: string, args: unknown) {
            const l: Llamada = { tabla: nombre, op: 'rpc', valores: args, filtros: [] }
            llamadas.push(l)
            return cadena(l)
        },
    }
    return { sb, llamadas }
}
