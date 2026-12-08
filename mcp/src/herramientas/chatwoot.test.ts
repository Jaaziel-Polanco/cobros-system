import { describe, it, expect, vi } from 'vitest'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { crearAlmacen } from '../almacen'
import { crearDoble } from '../prueba/supabase-doble'
import { registrarHerramientasChatwoot } from './chatwoot'
import type { ChatwootApi } from '../chatwoot/api'

async function conectar(cw: Partial<ChatwootApi>) {
    const doble = crearDoble()
    const server = new McpServer({ name: 'prueba', version: '0' })
    registrarHerramientasChatwoot(server, { sb: doble.sb as never, usuarioId: 'u1', cw: cw as ChatwootApi, almacen: crearAlmacen(':memory:') })
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'c', version: '0' })
    await Promise.all([server.connect(a), client.connect(b)])
    return { client, ...doble }
}

describe('herramientas de Chatwoot', () => {
    it('expone consultas, cambios y el envío en dos pasos', async () => {
        const { client } = await conectar({})
        const nombres = (await client.listTools()).tools.map(t => t.name)
        expect(nombres).toEqual(expect.arrayContaining([
            'cw_conversaciones', 'cw_mensajes', 'cw_buscar_contactos', 'cw_agentes', 'cw_equipos', 'cw_bandejas', 'cw_etiquetas',
            'cw_plantillas_whatsapp', 'cw_asignar', 'cw_etiquetar', 'cw_cambiar_estado', 'cw_nota_interna',
            'preparar_whatsapp', 'enviar_whatsapp',
        ]))
    })

    it('enviar WhatsApp se marca como acción que pide aprobación', async () => {
        const { client } = await conectar({})
        const t = (await client.listTools()).tools.find(x => x.name === 'enviar_whatsapp')!
        expect(t.annotations?.destructiveHint).toBe(true)
    })

    it('las bandejas nunca muestran la configuración del proveedor (credenciales)', async () => {
        const { client } = await conectar({
            bandejas: vi.fn(async () => [{ id: 7, name: 'Cobros', channel_type: 'Channel::Whatsapp', phone_number: '+1809', provider_config: { api_key: 'SECRETO' }, message_templates: [] }]) as never,
        })
        const r = await client.callTool({ name: 'cw_bandejas', arguments: {} })
        expect(JSON.stringify(r.content)).not.toContain('SECRETO')
        expect(JSON.stringify(r.content)).toContain('Cobros')
    })

    it('la nota interna va como privada y queda en el registro de acciones', async () => {
        const nota = vi.fn(async () => ({ id: 1 }))
        const { client, llamadas } = await conectar({ nota: nota as never })

        const r = await client.callTool({ name: 'cw_nota_interna', arguments: { conversacion_id: 12, texto: 'Llamar el lunes' } })

        expect(r.isError).toBeFalsy()
        expect(nota).toHaveBeenCalledWith(12, 'Llamar el lunes')
        expect(llamadas.find(l => l.tabla === 'mcp_acciones')!.valores).toMatchObject({ herramienta: 'cw_nota_interna' })
    })
})
