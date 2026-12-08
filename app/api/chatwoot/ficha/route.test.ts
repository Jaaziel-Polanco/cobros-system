import { describe, it, expect, vi, beforeEach } from 'vitest'

let user: { id: string } | null = { id: 'u-1' }
const consultas: { tabla: string; filtros: unknown[] }[] = []
const rpc = vi.fn(async () => ({ data: [{ id: 'c1', nombre: 'Ana', apellido: 'P', telefono: '8095550000', activo: true, agente_id: 'u-1' }], error: null }))

function tabla(nombre: string) {
    const q = { tabla: nombre, filtros: [] as unknown[] }
    consultas.push(q)
    const b: Record<string, unknown> = {}
    for (const m of ['select', 'in', 'eq', 'order', 'limit']) b[m] = (...a: unknown[]) => { q.filtros.push([m, ...a]); return b }
    b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok)
    return b
}

vi.mock('@/lib/supabase/server', () => ({
    createClient: async () => ({
        auth: { getUser: async () => ({ data: { user } }) },
        rpc,
        from: tabla,
    }),
}))

const get = async (tel?: string) => {
    const { GET } = await import('./route')
    return GET(new Request(`https://cobros.test/api/chatwoot/ficha${tel === undefined ? '' : `?telefono=${encodeURIComponent(tel)}`}`))
}

beforeEach(() => { vi.clearAllMocks(); consultas.length = 0; user = { id: 'u-1' } })

describe('GET /api/chatwoot/ficha', () => {
    it('sin sesión: 401', async () => {
        user = null
        expect((await get('8095550000')).status).toBe(401)
    })

    it('sin teléfono utilizable no consulta nada', async () => {
        const r = await get('12')
        expect(await r.json()).toEqual({ clientes: [], motivo: 'sin_telefono' })
        expect(rpc).not.toHaveBeenCalled()
    })

    it('busca con la sesión del agente y arma la ficha', async () => {
        const r = await get('+1 809-555-0000')
        const cuerpo = await r.json()

        expect(rpc).toHaveBeenCalledWith('buscar_clientes_por_telefono', { p_telefono: '+1 809-555-0000' })
        expect(cuerpo.clientes.map((c: { id: string }) => c.id)).toEqual(['c1'])
        expect(consultas.map(c => c.tabla).sort()).toEqual(['deudas', 'envios_log', 'pagos', 'profiles'])
    })
})
