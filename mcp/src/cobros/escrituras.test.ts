import { describe, it, expect } from 'vitest'
import { crearDoble } from '../prueba/supabase-doble'
import { hoyRD } from '@/lib/utils/fecha-rd'
import {
    registrarPago, marcarPeriodoPagado, cambiarEstadoCuenta, crearCliente, editarCliente,
    desactivarCliente, crearCuenta, reasignarCliente,
} from './escrituras'

const U = 'u-dueno'
const ID = '00000000-0000-4000-8000-000000000001'

describe('registrarPago', () => {
    it('usa registrar_pago_atomico a nombre del dueño, con período de hoy y la nota «vía Claude»', async () => {
        const { sb, llamadas } = crearDoble(l => l.op === 'rpc' ? { data: { ok: true, pago_id: 'p1', cliente_id: 'c1' }, error: null } : undefined)

        const r = await registrarPago(sb as never, U, { deuda_id: ID, monto: 500 })

        expect(r).toMatchObject({ ok: true, pago_id: 'p1' })
        const rpc = llamadas.find(l => l.op === 'rpc')!
        expect(rpc.tabla).toBe('registrar_pago_atomico')
        expect(rpc.valores).toMatchObject({ p_deuda_id: ID, p_monto_pago: 500, p_periodo: hoyRD(), p_registrado_por: U, p_nota: 'vía Claude' })
    })

    it('añade la nota del dueño después de «vía Claude»', async () => {
        const { sb, llamadas } = crearDoble(l => l.op === 'rpc' ? { data: { ok: true }, error: null } : undefined)
        await registrarPago(sb as never, U, { deuda_id: ID, monto: 500, nota: 'efectivo' })
        expect(llamadas.find(l => l.op === 'rpc')!.valores).toMatchObject({ p_nota: 'vía Claude · efectivo' })
    })

    it('un pago igual en los últimos minutos se rechaza (reintento) salvo confirmación', async () => {
        const repetido = (l: { tabla: string; op: string }) => l.tabla === 'pagos' && l.op === 'select' ? { data: [{ id: 'p0' }], error: null } : undefined
        const a = crearDoble(l => repetido(l) ?? (l.op === 'rpc' ? { data: { ok: true }, error: null } : undefined))

        const r = await registrarPago(a.sb as never, U, { deuda_id: ID, monto: 500 })

        expect(r).toMatchObject({ ok: false })
        expect(a.llamadas.some(l => l.op === 'rpc')).toBe(false)

        const b = crearDoble(l => repetido(l) ?? (l.op === 'rpc' ? { data: { ok: true }, error: null } : undefined))
        expect(await registrarPago(b.sb as never, U, { deuda_id: ID, monto: 500, confirmar_repetido: true })).toMatchObject({ ok: true })
    })

    it('el error de negocio del RPC vuelve como motivo', async () => {
        const { sb } = crearDoble(l => l.op === 'rpc' ? { data: { ok: false, error: 'La deuda no está activa' }, error: null } : undefined)
        expect(await registrarPago(sb as never, U, { deuda_id: ID, monto: 5 })).toEqual({ ok: false, motivo: 'La deuda no está activa' })
    })
})

describe('marcarPeriodoPagado', () => {
    it('avanza el período con la cuota de la cuenta', async () => {
        const { sb, llamadas } = crearDoble(l => {
            if (l.tabla === 'deudas') return { data: { cuota_mensual: 1200 }, error: null }
            if (l.op === 'rpc') return { data: { ok: true }, error: null }
        })
        await marcarPeriodoPagado(sb as never, U, { deuda_id: ID, periodo: '2026-12-15' })
        expect(llamadas.find(l => l.op === 'rpc')!.valores).toMatchObject({ p_monto_pago: 1200, p_periodo: '2026-12-15', p_avanzar_sin_monto: true })
    })
})

describe('cambiarEstadoCuenta', () => {
    it('saldar pone también la etapa en saldado', async () => {
        const { sb, llamadas } = crearDoble(l => l.op === 'update' ? { data: { id: ID }, error: null } : undefined)
        await cambiarEstadoCuenta(sb as never, { deuda_id: ID, accion: 'saldar' })
        expect(llamadas[0]).toMatchObject({ tabla: 'deudas', op: 'update', valores: { estado: 'saldado', etapa: 'saldado' } })
    })

    it('pausar solo toca pausado', async () => {
        const { sb, llamadas } = crearDoble(l => l.op === 'update' ? { data: { id: ID }, error: null } : undefined)
        await cambiarEstadoCuenta(sb as never, { deuda_id: ID, accion: 'pausar' })
        expect(llamadas[0].valores).toEqual({ pausado: true })
    })
})

const clienteValido = { nombre: 'Ana', apellido: 'Pérez', telefono: '8095550000' }

describe('crearCliente / editarCliente', () => {
    it('teléfono repetido: devuelve de quién es, sin lanzar', async () => {
        const { sb } = crearDoble(l => l.op === 'insert' ? {
            data: null,
            error: { code: '23505', message: 'TELEFONO_DUPLICADO', details: JSON.stringify({ cliente_id: 'c9', nombre: 'ANA P', telefono: '8095550000', agente: 'Agente X' }) },
        } : undefined)

        const r = await crearCliente(sb as never, clienteValido)

        expect(r).toMatchObject({ ok: false })
        expect((r as { motivo: string }).motivo).toContain('ya está registrado')
    })

    it('datos inválidos: motivo legible', async () => {
        const { sb } = crearDoble()
        expect(await crearCliente(sb as never, { ...clienteValido, telefono: '12' })).toMatchObject({ ok: false })
    })

    it('editar mezcla con lo que ya tiene el cliente', async () => {
        const { sb, llamadas } = crearDoble(l => {
            if (l.op === 'select') return { data: { ...clienteValido, dni_ruc: null, email: null, direccion: null, notas: 'vieja', agente_id: null }, error: null }
            if (l.op === 'update') return { data: { id: ID }, error: null }
        })
        await editarCliente(sb as never, { cliente_id: ID, cambios: { telefono: '8295551111' } })
        expect(llamadas.find(l => l.op === 'update')!.valores).toMatchObject({ nombre: 'Ana', telefono: '8295551111', notas: 'vieja' })
    })
})

describe('desactivarCliente', () => {
    it('con cuentas activas se rechaza y no toca el cliente', async () => {
        const { sb, llamadas } = crearDoble(l => l.tabla === 'deudas' ? { data: [{ id: 'd1', saldo_pendiente: 100 }], error: null } : undefined)

        expect(await desactivarCliente(sb as never, { cliente_id: ID })).toMatchObject({ ok: false })
        expect(llamadas.some(l => l.op === 'update')).toBe(false)
    })

    it('sin cuentas activas: activo = false (no se borra)', async () => {
        const { sb, llamadas } = crearDoble(l => l.op === 'update' ? { data: { id: ID }, error: null } : undefined)
        expect(await desactivarCliente(sb as never, { cliente_id: ID })).toMatchObject({ ok: true })
        expect(llamadas.find(l => l.op === 'update')!.valores).toEqual({ activo: false })
    })
})

describe('crearCuenta', () => {
    it('calcula atraso y etapa, guarda la configuración y no envía nada', async () => {
        const { sb, llamadas } = crearDoble(l => l.tabla === 'deudas' && l.op === 'insert' ? { data: { id: 'd-nueva' }, error: null } : undefined)

        const r = await crearCuenta(sb as never, { cliente_id: ID, fecha_corte: '2099-01-15', frecuencia_pago: 'mensual', monto_original: 1000, saldo_pendiente: 1000, cuota_mensual: 100 })

        expect(r).toMatchObject({ ok: true, deuda_id: 'd-nueva' })
        expect(llamadas.find(l => l.tabla === 'deudas')!.valores).toMatchObject({ etapa: 'preventivo', monto_original: 1000, cuota_mensual: 100 })
        expect(llamadas.find(l => l.tabla === 'configuracion_recordatorio')!.valores).toMatchObject({ deuda_id: 'd-nueva', dias_antes_vencimiento: 3 })
        expect(llamadas.map(l => l.tabla).sort()).toEqual(['configuracion_recordatorio', 'deudas'])
    })

    it('saldo mayor que el monto: rechazo', async () => {
        const { sb } = crearDoble()
        expect(await crearCuenta(sb as never, { cliente_id: ID, fecha_corte: '2099-01-15', frecuencia_pago: 'mensual', monto_original: 100, saldo_pendiente: 500 }))
            .toMatchObject({ ok: false })
    })
})

describe('reasignarCliente', () => {
    it('cambia el agente del cliente (las cuentas activas las mueve el trigger)', async () => {
        const { sb, llamadas } = crearDoble(l => l.op === 'update' ? { data: { id: ID }, error: null } : undefined)
        await reasignarCliente(sb as never, { cliente_id: ID, agente_id: ID })
        expect(llamadas).toHaveLength(1)
        expect(llamadas[0]).toMatchObject({ tabla: 'clientes', valores: { agente_id: ID } })
    })
})
