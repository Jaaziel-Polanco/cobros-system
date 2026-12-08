import { describe, it, expect } from 'vitest'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { crearDoble, type Responder } from '../prueba/supabase-doble'
import { registrarHerramientasCobros } from './cobros'

const ID = '00000000-0000-4000-8000-000000000001'

async function conectar(responder?: Responder) {
    const doble = crearDoble(responder)
    const server = new McpServer({ name: 'prueba', version: '0' })
    registrarHerramientasCobros(server, { sb: doble.sb as never, usuarioId: 'u-dueno' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'c', version: '0' })
    await Promise.all([server.connect(a), client.connect(b)])
    return { client, ...doble }
}

describe('herramientas de cobros', () => {
    it('expone lecturas y escrituras, y ninguna de borrar', async () => {
        const { client } = await conectar()
        const nombres = (await client.listTools()).tools.map(t => t.name)

        expect(nombres).toEqual(expect.arrayContaining([
            'buscar_clientes', 'ficha_cliente', 'listar_cuentas', 'resumen_cartera', 'listar_pagos',
            'historial_recordatorios', 'listar_sorteos', 'listar_boletos', 'listar_agentes', 'listar_plantillas',
            'registrar_pago', 'marcar_periodo_pagado', 'cambiar_estado_cuenta', 'crear_cliente', 'editar_cliente',
            'desactivar_cliente', 'crear_cuenta', 'editar_cuenta', 'reasignar_cliente',
        ]))
        expect(nombres.some(n => /borrar|eliminar|delete|sql/i.test(n))).toBe(false)
    })

    it('las lecturas se marcan de solo lectura y las escrituras no', async () => {
        const { client } = await conectar()
        const tools = (await client.listTools()).tools
        expect(tools.find(t => t.name === 'resumen_cartera')!.annotations?.readOnlyHint).toBe(true)
        expect(tools.find(t => t.name === 'registrar_pago')!.annotations?.readOnlyHint).toBe(false)
    })

    it('pagos y cambios de estado de una cuenta piden aprobación (destructiveHint)', async () => {
        const { client } = await conectar()
        const tools = (await client.listTools()).tools
        for (const n of ['registrar_pago', 'marcar_periodo_pagado', 'cambiar_estado_cuenta']) {
            expect(tools.find(t => t.name === n)!.annotations?.destructiveHint, n).toBe(true)
        }
        expect(tools.find(t => t.name === 'editar_cliente')!.annotations?.destructiveHint).toBe(false)
    })

    it('cada escritura deja su rastro en mcp_acciones a nombre del dueño', async () => {
        const { client, llamadas } = await conectar(l => l.op === 'rpc' ? { data: { ok: true, pago_id: 'p1', cliente_id: 'c1' }, error: null } : undefined)

        const r = await client.callTool({ name: 'registrar_pago', arguments: { deuda_id: ID, monto: 300 } })

        expect(r.isError).toBeFalsy()
        const acc = llamadas.find(l => l.tabla === 'mcp_acciones')!
        expect(acc.valores).toMatchObject({ usuario_id: 'u-dueno', herramienta: 'registrar_pago', resultado: 'ok', ids: expect.arrayContaining([ID, 'p1']) })
    })

    it('un rechazo de negocio vuelve como error legible y también queda registrado', async () => {
        const { client, llamadas } = await conectar(l => l.tabla === 'deudas' ? { data: [{ id: 'd1' }], error: null } : undefined)

        const r = await client.callTool({ name: 'desactivar_cliente', arguments: { cliente_id: ID } })

        expect(r.isError).toBe(true)
        expect(JSON.stringify(r.content)).toContain('cuenta(s) activa(s)')
        expect(llamadas.find(l => l.tabla === 'mcp_acciones')!.valores).toMatchObject({ herramienta: 'desactivar_cliente' })
    })

    it('argumentos inválidos no llegan a la base', async () => {
        const { client, llamadas } = await conectar()
        const r = await client.callTool({ name: 'registrar_pago', arguments: { deuda_id: 'no-es-uuid', monto: 300 } })
        expect(r.isError).toBe(true)
        expect(llamadas).toHaveLength(0)
    })
})
