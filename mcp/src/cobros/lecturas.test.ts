import { describe, it, expect } from 'vitest'
import { crearBaseFalsa, type Fila } from '@/lib/supabase/postgrest-falso'
import { crearDoble } from '../prueba/supabase-doble'
import { buscarClientes, listarCuentas, resumenCartera } from './lecturas'

function deudas(n: number, extra: (i: number) => Partial<Fila> = () => ({})): Fila[] {
    return Array.from({ length: n }, (_, i) => ({
        id: `d${String(i).padStart(5, '0')}`, estado: 'activo', etapa: i % 2 ? 'mora_alta' : 'preventivo',
        agente_id: i % 3 ? 'a1' : 'a2', saldo_pendiente: 10, dias_atraso: i % 40, pausado: false, ...extra(i),
    }))
}

describe('resumenCartera', () => {
    it('cuenta todas las cuentas activas aunque pasen de 1000 (PostgREST corta sin avisar)', async () => {
        const db = { deudas: deudas(1500), profiles: [{ id: 'a1', full_name: 'Uno' }, { id: 'a2', full_name: 'Dos' }] }

        const r = await resumenCartera(crearBaseFalsa(db) as never)

        expect(r.cuentas_activas).toBe(1500)
        expect(r.saldo_total).toBe(15000)
        expect(r.por_etapa.preventivo.cuentas + r.por_etapa.mora_alta.cuentas).toBe(1500)
        expect(r.por_agente.find(a => a.agente === 'Dos')!.cuentas).toBe(500)
    })
})

describe('listarCuentas', () => {
    it('totales sobre todas las que cumplen el filtro; la lista se recorta al límite, las más atrasadas primero', async () => {
        const db = { deudas: deudas(1200, i => ({ estado: i < 1100 ? 'activo' : 'saldado' })) }

        const r = await listarCuentas(crearBaseFalsa(db) as never, { estado: 'activo', limite: 5 })

        expect(r.total).toBe(1100)
        expect(r.saldo_total).toBe(11000)
        expect(r.cuentas).toHaveLength(5)
        expect(r.cuentas[0].dias_atraso).toBe(39)
    })

    it('filtra por atraso mínimo', async () => {
        const r = await listarCuentas(crearBaseFalsa({ deudas: deudas(80) }) as never, { atraso_min: 30 })
        expect(r.total).toBe(20)
    })
})

describe('buscarClientes', () => {
    it('con un número usa la búsqueda por teléfono normalizado', async () => {
        const { sb, llamadas } = crearDoble(l => l.op === 'rpc' ? { data: [{ id: 'c1', nombre: 'Ana', apellido: 'P', activo: true }], error: null } : undefined)

        const r = await buscarClientes(sb as never, { texto: '+1 (809) 555-0000' })

        expect(llamadas[0]).toMatchObject({ op: 'rpc', tabla: 'buscar_clientes_por_telefono' })
        expect(r.map(c => c.id)).toEqual(['c1'])
    })

    it('por nombre: exige todas las palabras, sin importar tildes ni mayúsculas', async () => {
        const { sb, llamadas } = crearDoble(l => l.tabla === 'clientes' ? {
            data: [
                { id: 'c1', nombre: 'José', apellido: 'Pérez', dni_ruc: null, activo: true },
                { id: 'c2', nombre: 'José', apellido: 'Gómez', dni_ruc: null, activo: true },
            ], error: null,
        } : undefined)

        const r = await buscarClientes(sb as never, { texto: 'jose perez' })

        expect(r.map(c => c.id)).toEqual(['c1'])
        expect(JSON.stringify(llamadas[0].filtros)).toContain('activo')
    })

    it('caracteres de la sintaxis de filtros no llegan a la consulta', async () => {
        const { sb, llamadas } = crearDoble()
        await buscarClientes(sb as never, { texto: 'ana),id.eq.(x' })
        const or = llamadas[0].filtros.find(f => f[0] === 'or')!
        expect(String(or[1])).not.toMatch(/[(),]id\.eq/)
    })
})
