import { describe, it, expect, vi } from 'vitest'
import { crearAlmacen } from '../almacen'
import { crearDoble } from '../prueba/supabase-doble'
import { prepararEnvio, enviarPreparado, telefonoE164 } from './whatsapp'
import type { ChatwootApi } from './api'

const PLANTILLAS = [
    { name: 'recordatorio_preventivo', language: 'es', status: 'APPROVED', category: 'UTILITY',
        components: [{ type: 'BODY', text: 'Hola {{1}}, tu pago vence el *{{2}}*.' }] },
    { name: 'con_imagen', language: 'es', status: 'APPROVED', category: 'MARKETING',
        components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Hola {{1}}' }] },
    { name: 'pendiente', language: 'es', status: 'PENDING', category: 'UTILITY', components: [{ type: 'BODY', text: 'x' }] },
]
const BANDEJAS = [
    { id: 7, name: 'Cuentas Por Cobrar', channel_type: 'Channel::Whatsapp', phone_number: '+18095550001', message_templates: PLANTILLAS },
    { id: 4, name: 'Inversiones Hector Cordero', channel_type: 'Channel::Whatsapp', phone_number: '+18095550002', message_templates: [] },
]

function api(over: Partial<ChatwootApi> = {}): ChatwootApi {
    return {
        bandejas: vi.fn(async () => BANDEJAS),
        conversacion: vi.fn(async (id: number) => ({ id, inbox_id: 7, can_reply: id !== 2, meta: { sender: { id: 50, name: 'Ana', phone_number: '+18095550000' } } })),
        buscarContactos: vi.fn(async () => []),
        conversacionesDeContacto: vi.fn(async () => []),
        crearContacto: vi.fn(async () => ({ id: 99 })),
        crearConversacion: vi.fn(async () => ({ id: 500 })),
        enviarMensaje: vi.fn(async () => ({ id: 900 })),
        ...over,
    } as unknown as ChatwootApi
}

function montar(a = api(), responder?: Parameters<typeof crearDoble>[0]) {
    const almacen = crearAlmacen(':memory:')
    const doble = crearDoble(responder ?? (l => l.op === 'rpc' ? { data: [{ id: 'c1', activo: true }], error: null }
        : l.tabla === 'deudas' ? { data: [{ id: 'd1', etapa: 'preventivo' }], error: null } : undefined))
    return { deps: { cw: a, sb: doble.sb as never, almacen, usuarioId: 'u1' }, api: a, almacen, ...doble }
}

describe('telefonoE164', () => {
    it.each([['809-555-0000', '+18095550000'], ['1 (829) 555 0000', '+18295550000'], ['+34 600 000 000', '+34600000000']])('%s → %s', (a, b) => {
        expect(telefonoE164(a)).toBe(b)
    })
    it('número corto: null', () => { expect(telefonoE164('5550000')).toBeNull() })
})

describe('prepararEnvio', () => {
    it('la bandeja es obligatoria y debe existir', async () => {
        const { deps } = montar()
        const r = await prepararEnvio(deps, { bandeja: 'Otra', destinatarios: [{ conversacion_id: 1 }], texto: 'hola' })
        expect(r).toMatchObject({ ok: false })
        expect((r as { motivo: string }).motivo).toContain('Cuentas Por Cobrar')
    })

    it('texto libre fuera de la ventana de 24 h: rechazo antes de enviar nada', async () => {
        const { deps, almacen } = montar()
        const r = await prepararEnvio(deps, { bandeja: 'Cuentas Por Cobrar', destinatarios: [{ conversacion_id: 2 }], texto: 'hola' })
        expect(r).toMatchObject({ ok: false })
        expect((r as { motivo: string }).motivo).toMatch(/24 h/)
        expect(almacen.tomarVista('x', 'u1')).toBeNull()
    })

    it('texto libre dentro de la ventana: vista previa con número de origen y mensaje', async () => {
        const { deps } = montar()
        const r = await prepararEnvio(deps, { bandeja: 'cuentas por cobrar', destinatarios: [{ conversacion_id: 1 }], texto: 'Hola Ana' })
        expect(r).toMatchObject({ ok: true, total: 1, bandeja: { nombre: 'Cuentas Por Cobrar', numero: '+18095550001' } })
        expect((r as { destinatarios: { mensaje: string }[] }).destinatarios[0].mensaje).toBe('Hola Ana')
    })

    it('conversación de otra bandeja: rechazo', async () => {
        const { deps } = montar()
        const r = await prepararEnvio(deps, { bandeja: 'Inversiones Hector Cordero', destinatarios: [{ conversacion_id: 1 }], texto: 'x' })
        expect(r).toMatchObject({ ok: false })
    })

    it('plantilla: no aprobada, inexistente, con cabecera multimedia o con parámetros que no cuadran → rechazo', async () => {
        const { deps } = montar()
        const base = { bandeja: 'Cuentas Por Cobrar', destinatarios: [{ conversacion_id: 2 }] }
        for (const plantilla of [
            { nombre: 'pendiente' }, { nombre: 'no_existe' }, { nombre: 'con_imagen', parametros: ['Ana'] },
            { nombre: 'recordatorio_preventivo', parametros: ['Ana'] },
        ]) {
            expect(await prepararEnvio(deps, { ...base, plantilla })).toMatchObject({ ok: false })
        }
    })

    it('plantilla con parámetros por destinatario, también a un número sin conversación', async () => {
        const { deps } = montar()
        const r = await prepararEnvio(deps, {
            bandeja: 'Cuentas Por Cobrar',
            plantilla: { nombre: 'recordatorio_preventivo' },
            destinatarios: [
                { conversacion_id: 2, parametros: ['Ana', '15/12/2026'] },
                { telefono: '809-555-7777', nombre: 'Luis', parametros: ['Luis', '20/12/2026'] },
            ],
        }) as { ok: true; destinatarios: { mensaje: string; conversacion: unknown }[] }

        expect(r.ok).toBe(true)
        expect(r.destinatarios.map(d => d.mensaje)).toEqual(['Hola Ana, tu pago vence el *15/12/2026*.', 'Hola Luis, tu pago vence el *20/12/2026*.'])
        expect(r.destinatarios[1].conversacion).toBe('nueva')
    })

    it('el mismo destinatario dos veces: rechazo', async () => {
        const { deps } = montar()
        expect(await prepararEnvio(deps, { bandeja: 'Cuentas Por Cobrar', destinatarios: [{ conversacion_id: 1 }, { conversacion_id: 1 }], texto: 'x' }))
            .toMatchObject({ ok: false })
    })

    it('texto libre a un número sin conversación: rechazo (solo plantilla)', async () => {
        const { deps } = montar()
        expect(await prepararEnvio(deps, { bandeja: 'Cuentas Por Cobrar', destinatarios: [{ telefono: '8095557777' }], texto: 'hola' }))
            .toMatchObject({ ok: false })
    })
})

describe('enviarPreparado', () => {
    it('envía lo que se previsualizó, una sola vez, y lo registra en envios_log', async () => {
        const m = montar()
        const p = await prepararEnvio(m.deps, { bandeja: 'Cuentas Por Cobrar', destinatarios: [{ conversacion_id: 1 }], texto: 'Hola Ana' }) as { vista_previa_id: string }

        const r = await enviarPreparado(m.deps, { vista_previa_id: p.vista_previa_id })

        expect(r).toMatchObject({ ok: true, enviados: 1 })
        expect(m.api.enviarMensaje).toHaveBeenCalledWith(1, { content: 'Hola Ana' })
        const log = m.llamadas.find(l => l.tabla === 'envios_log')!
        expect(log.valores).toMatchObject({ cliente_id: 'c1', deuda_id: 'd1', enviado_por: 'manual', agente_id: 'u1', estado: 'enviado', payload: { origen: 'mcp' } })
        expect(await enviarPreparado(m.deps, { vista_previa_id: p.vista_previa_id })).toMatchObject({ ok: false })
        expect(m.api.enviarMensaje).toHaveBeenCalledTimes(1)
    })

    it('a un número nuevo crea contacto y conversación con la plantilla', async () => {
        const m = montar()
        const p = await prepararEnvio(m.deps, {
            bandeja: 'Cuentas Por Cobrar', plantilla: { nombre: 'recordatorio_preventivo', parametros: ['Luis', '20/12'] },
            destinatarios: [{ telefono: '8095557777', nombre: 'Luis' }],
        }) as { vista_previa_id: string }

        await enviarPreparado(m.deps, { vista_previa_id: p.vista_previa_id })

        expect(m.api.crearContacto).toHaveBeenCalledWith({ name: 'Luis', phone_number: '+18095557777' })
        expect(m.api.crearConversacion).toHaveBeenCalledWith({
            inbox_id: 7, contact_id: 99,
            message: { content: 'Hola Luis, tu pago vence el *20/12*.', template_params: { name: 'recordatorio_preventivo', category: 'UTILITY', language: 'es', processed_params: { body: { 1: 'Luis', 2: '20/12' } } } },
        })
    })

    it('id de otra persona o inexistente: no envía nada', async () => {
        const m = montar()
        const p = await prepararEnvio(m.deps, { bandeja: 'Cuentas Por Cobrar', destinatarios: [{ conversacion_id: 1 }], texto: 'x' }) as { vista_previa_id: string }

        expect(await enviarPreparado({ ...m.deps, usuarioId: 'otro' }, { vista_previa_id: p.vista_previa_id })).toMatchObject({ ok: false })
        expect(await enviarPreparado(m.deps, { vista_previa_id: 'vp_nada' })).toMatchObject({ ok: false })
        expect(m.api.enviarMensaje).not.toHaveBeenCalled()
    })

    it('si un envío falla, sigue con los demás y lo informa', async () => {
        const a = api({ enviarMensaje: vi.fn().mockRejectedValueOnce(new Error('422')).mockResolvedValue({ id: 1 }) as never })
        const m = montar(a)
        const p = await prepararEnvio(m.deps, { bandeja: 'Cuentas Por Cobrar', destinatarios: [{ conversacion_id: 1 }, { conversacion_id: 3 }], texto: 'x' }) as { vista_previa_id: string }

        const r = await enviarPreparado(m.deps, { vista_previa_id: p.vista_previa_id })

        expect(r).toMatchObject({ ok: true, enviados: 1, fallidos: 1 })
    })
})
