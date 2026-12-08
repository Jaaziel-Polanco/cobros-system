import { describe, it, expect } from 'vitest'
import { armarFicha } from './ficha'

const cliente = (id: string, activo = true) => ({
    id, nombre: 'Ana', apellido: id, telefono: '8095550000', activo,
    agente: { full_name: 'Agente X' },
})
const deuda = (id: string, cliente_id: string, estado: string) => ({
    id, cliente_id, descripcion: id, estado, etapa: 'preventivo', dias_atraso: 0,
    fecha_corte: '2026-12-15', saldo_pendiente: 100, frecuencia_pago: 'mensual', pausado: false,
    agente: { full_name: 'Agente X' },
})
const pago = (id: string, cliente_id: string, created_at: string) => ({ id, cliente_id, deuda_id: 'd', monto: 10, periodo: '2026-12', created_at })

describe('armarFicha', () => {
    it('dos clientes activos con el mismo número quedan marcados como duplicado', () => {
        const f = armarFicha([cliente('a'), cliente('b')], [], [], [])

        expect(f.map(c => c.duplicado)).toEqual([true, true])
    })

    it('un solo cliente activo no es duplicado aunque haya uno inactivo', () => {
        const f = armarFicha([cliente('viejo', false), cliente('nuevo')], [], [], [])

        expect(f.map(c => [c.id, c.duplicado])).toEqual([['nuevo', false], ['viejo', false]])
    })

    it('las cuentas activas van antes que las saldadas', () => {
        const f = armarFicha([cliente('a')], [deuda('d1', 'a', 'saldado'), deuda('d2', 'a', 'activo')], [], [])

        expect(f[0].cuentas.map(d => d.id)).toEqual(['d2', 'd1'])
    })

    it('solo los 5 pagos más recientes de cada cliente', () => {
        const pagos = Array.from({ length: 7 }, (_, i) => pago(`p${i}`, 'a', `2026-12-0${i + 1}T00:00:00Z`))

        const f = armarFicha([cliente('a')], [], pagos, [])

        expect(f[0].pagos.map(p => p.id)).toEqual(['p6', 'p5', 'p4', 'p3', 'p2'])
    })

    it('cada cliente solo lleva sus propias cuentas', () => {
        const f = armarFicha([cliente('a'), cliente('b', false)], [deuda('d1', 'b', 'activo')], [], [])

        expect(f.find(c => c.id === 'a')!.cuentas).toEqual([])
        expect(f.find(c => c.id === 'b')!.cuentas.map(d => d.id)).toEqual(['d1'])
    })
})
