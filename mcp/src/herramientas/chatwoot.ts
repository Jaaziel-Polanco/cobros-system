import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ChatwootApi } from '../chatwoot/api.js'
import type { Almacen } from '../almacen.js'
import { enviarPreparado, prepararEnvio, MAX_DESTINATARIOS } from '../chatwoot/whatsapp.js'
import { ESCRITURA, LECTURA, escribir, leer, type ContextoCobros } from './comun.js'

export interface ContextoChatwoot extends ContextoCobros {
    cw: ChatwootApi
    almacen: Almacen
}

const convId = z.number().int().positive()
const ok = <T extends object>(x: T) => ({ ok: true as const, ...x })

export function registrarHerramientasChatwoot(server: McpServer, ctx: ContextoChatwoot) {
    const { cw } = ctx

    // ─── LECTURAS ─────────────────────────────────────────────
    server.registerTool('cw_conversaciones', {
        title: 'Conversaciones de Chatwoot',
        description: 'Lista conversaciones (25 por página) por estado, bandeja, asignación, etiquetas o texto.',
        inputSchema: {
            estado: z.enum(['open', 'resolved', 'pending', 'snoozed', 'all']).optional(),
            bandeja_id: z.number().int().optional(),
            asignacion: z.enum(['me', 'unassigned', 'all', 'assigned']).optional(),
            etiquetas: z.array(z.string()).optional(),
            texto: z.string().optional().describe('Busca en los mensajes'),
            pagina: z.number().int().min(1).optional(),
        },
        annotations: LECTURA,
    }, a => leer(async () => (await cw.conversaciones({
        status: a.estado, inbox_id: a.bandeja_id, assignee_type: a.asignacion, labels: a.etiquetas, q: a.texto, page: a.pagina,
    })).map(c => ({
        id: c.id, bandeja_id: c.inbox_id, estado: c.status, dentro_de_ventana_24h: c.can_reply, etiquetas: c.labels,
        contacto: c.meta?.sender ? { id: c.meta.sender.id, nombre: c.meta.sender.name, telefono: c.meta.sender.phone_number } : null,
        asignado_a: c.meta?.assignee?.name ?? null,
        ultima_actividad: c.last_activity_at ? new Date(c.last_activity_at * 1000).toISOString() : null,
    }))))

    server.registerTool('cw_mensajes', {
        title: 'Mensajes de una conversación',
        description: 'Últimos mensajes de una conversación (incluye notas internas, marcadas como privadas).',
        inputSchema: { conversacion_id: convId }, annotations: LECTURA,
    }, a => leer(async () => (await cw.mensajes(a.conversacion_id)).slice(-50).map(m => ({
        id: m.id, tipo: ({ 0: 'entrante', 1: 'saliente', 2: 'actividad', 3: 'plantilla' } as Record<number, string>)[m.message_type as number] ?? m.message_type,
        privado: m.private, texto: m.content, de: (m.sender as { name?: string } | null)?.name ?? null,
        fecha: typeof m.created_at === 'number' ? new Date(m.created_at * 1000).toISOString() : m.created_at,
    }))))

    server.registerTool('cw_buscar_contactos', {
        title: 'Buscar contactos', description: 'Busca contactos de Chatwoot por nombre, teléfono o correo.',
        inputSchema: { texto: z.string().min(2) }, annotations: LECTURA,
    }, a => leer(async () => (await cw.buscarContactos(a.texto)).map(c => ({ id: c.id, nombre: c.name, telefono: c.phone_number, correo: c.email }))))

    server.registerTool('cw_agentes', { title: 'Agentes de Chatwoot', description: 'Agentes con su id, rol y disponibilidad.', annotations: LECTURA },
        () => leer(async () => (await cw.agentes()).map(x => ({ id: x.id, nombre: x.name, correo: x.email, rol: x.role, disponibilidad: x.availability_status }))))

    server.registerTool('cw_equipos', { title: 'Equipos de Chatwoot', description: 'Equipos con su id.', annotations: LECTURA },
        () => leer(async () => (await cw.equipos()).map(x => ({ id: x.id, nombre: x.name }))))

    server.registerTool('cw_etiquetas', { title: 'Etiquetas de Chatwoot', description: 'Etiquetas disponibles.', annotations: LECTURA },
        () => leer(async () => (await cw.etiquetas()).map(x => x.title)))

    server.registerTool('cw_bandejas', {
        title: 'Bandejas de Chatwoot',
        description: 'Bandejas (números de WhatsApp y otros canales) con su id; para enviar WhatsApp hay que elegir una.',
        annotations: LECTURA,
    }, () => leer(async () => (await cw.bandejas()).map(b => ({
        id: b.id, nombre: b.name, canal: b.channel_type, numero: b.phone_number ?? null,
        plantillas_aprobadas: (b.message_templates ?? []).filter(t => t.status === 'APPROVED').length,
    }))))

    server.registerTool('cw_plantillas_whatsapp', {
        title: 'Plantillas de WhatsApp',
        description: 'Plantillas aprobadas de una bandeja de WhatsApp, con su texto y cuántos parámetros piden.',
        inputSchema: { bandeja: z.string().describe('Nombre o id de la bandeja') }, annotations: LECTURA,
    }, a => leer(async () => {
        const b = (await cw.bandejas()).find(x => String(x.id) === a.bandeja.trim() || x.name.toLowerCase() === a.bandeja.trim().toLowerCase())
        if (!b) throw new Error(`Bandeja «${a.bandeja}» no encontrada`)
        return (b.message_templates ?? []).filter(t => t.status === 'APPROVED').map(t => {
            const cuerpo = t.components?.find(c => c.type === 'BODY')?.text ?? ''
            const nums = [...cuerpo.matchAll(/\{\{(\d+)\}\}/g)].map(m => Number(m[1]))
            return { nombre: t.name, idioma: t.language, categoria: t.category, parametros: nums.length ? Math.max(...nums) : 0, texto: cuerpo,
                componentes: t.components?.map(c => c.format ? `${c.type}:${c.format}` : c.type) }
        })
    }))

    // ─── CAMBIOS ──────────────────────────────────────────────
    server.registerTool('cw_asignar', {
        title: 'Asignar conversación',
        description: 'Asigna una conversación a un agente y/o a un equipo de Chatwoot (ids de cw_agentes / cw_equipos).',
        inputSchema: { conversacion_id: convId, agente_id: z.number().int().optional(), equipo_id: z.number().int().optional() },
        annotations: ESCRITURA,
    }, a => escribir(ctx, 'cw_asignar', a, async () => {
        if (!a.agente_id && !a.equipo_id) return { ok: false, motivo: 'Indica agente_id o equipo_id.' }
        await cw.asignar(a.conversacion_id, { assignee_id: a.agente_id, team_id: a.equipo_id })
        return ok({})
    }))

    server.registerTool('cw_etiquetar', {
        title: 'Etiquetar conversación',
        description: 'Deja la conversación con exactamente estas etiquetas (incluye las que ya tenía si quieres conservarlas).',
        inputSchema: { conversacion_id: convId, etiquetas: z.array(z.string()) }, annotations: ESCRITURA,
    }, a => escribir(ctx, 'cw_etiquetar', a, async () => { await cw.etiquetar(a.conversacion_id, a.etiquetas); return ok({}) }))

    server.registerTool('cw_cambiar_estado', {
        title: 'Cambiar estado de conversación', description: 'Abrir, resolver, dejar pendiente o posponer una conversación.',
        inputSchema: { conversacion_id: convId, estado: z.enum(['open', 'resolved', 'pending', 'snoozed']) }, annotations: ESCRITURA,
    }, a => escribir(ctx, 'cw_cambiar_estado', a, async () => { await cw.cambiarEstado(a.conversacion_id, a.estado); return ok({}) }))

    server.registerTool('cw_nota_interna', {
        title: 'Nota interna', description: 'Deja una nota interna (solo la ve el equipo, no el cliente) en una conversación.',
        inputSchema: { conversacion_id: convId, texto: z.string().min(1).max(4000) }, annotations: ESCRITURA,
    }, a => escribir(ctx, 'cw_nota_interna', a, async () => ok({ mensaje_id: (await cw.nota(a.conversacion_id, a.texto)).id })))

    // ─── WHATSAPP ─────────────────────────────────────────────
    server.registerTool('preparar_whatsapp', {
        title: 'Preparar WhatsApp (vista previa)',
        description: `Paso 1 de 2 para mandar WhatsApp a clientes. No envía nada: devuelve la vista previa (número de origen, cada destinatario y su mensaje exacto) y un vista_previa_id válido 15 min. La bandeja es obligatoria: elígela según lo que pida el dueño (cw_bandejas). Texto libre solo a conversaciones dentro de la ventana de 24 h; fuera de ella o a números sin conversación, plantilla aprobada (cw_plantillas_whatsapp) con sus parámetros, que pueden ir por destinatario. Hasta ${MAX_DESTINATARIOS} destinatarios.`,
        inputSchema: {
            bandeja: z.string().describe('Nombre o id de la bandeja de WhatsApp desde la que se envía'),
            destinatarios: z.array(z.object({
                conversacion_id: convId.optional(),
                telefono: z.string().optional(),
                nombre: z.string().optional(),
                parametros: z.array(z.string()).optional().describe('Parámetros de la plantilla para este destinatario'),
            })).min(1).max(MAX_DESTINATARIOS),
            texto: z.string().min(1).max(4096).optional(),
            plantilla: z.object({ nombre: z.string(), idioma: z.string().optional(), parametros: z.array(z.string()).optional() }).optional(),
        },
        annotations: { ...LECTURA, openWorldHint: true },
    }, a => leer(async () => {
        const r = await prepararEnvio({ cw, sb: ctx.sb, almacen: ctx.almacen, usuarioId: ctx.usuarioId }, a)
        if (!r.ok) throw new Error(r.motivo)
        return r
    }))

    server.registerTool('enviar_whatsapp', {
        title: 'Enviar WhatsApp (confirmado)',
        description: 'Paso 2 de 2: envía exactamente lo de la vista previa. Úsala SOLO después de mostrarle la vista previa al dueño y de que la confirme. Cada id sirve una vez.',
        inputSchema: { vista_previa_id: z.string() },
        // destructiveHint: el cliente MCP pide aprobación antes de usarla; el
        // modelo podría saltarse la vista previa (p. ej. por un mensaje de un
        // cliente con instrucciones), la aprobación del dueño no.
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    }, a => escribir(ctx, 'enviar_whatsapp', a, () => enviarPreparado({ cw, sb: ctx.sb, almacen: ctx.almacen, usuarioId: ctx.usuarioId }, a)))
}
