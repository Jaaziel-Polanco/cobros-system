/**
 * Envío de WhatsApp desde el MCP, siempre en dos pasos:
 *
 *   prepararEnvio → vista previa (destinatarios, número de origen y el
 *   mensaje exacto de cada uno) con un id válido 15 minutos;
 *   enviarPreparado(id) → envía exactamente eso, una sola vez.
 *
 * Así no sale nada que el dueño no haya visto y confirmado, aunque su
 * cliente MCP no pida aprobación de herramientas.
 *
 * Reglas de WhatsApp: el texto libre solo vale dentro de la ventana de 24 h
 * de una conversación (`can_reply`). Fuera de ella, o a un número sin
 * conversación en esa bandeja, solo una plantilla aprobada. Se rechaza aquí
 * en vez de dejar que WhatsApp lo descarte en silencio.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Almacen } from '../almacen.js'
import type { Bandeja, ChatwootApi, Conversacion, MensajeSaliente, PlantillaWhatsApp } from './api.js'

export const MAX_DESTINATARIOS = 50

export interface Destinatario {
    conversacion_id?: number
    telefono?: string
    nombre?: string
    parametros?: string[]
}

export interface PedidoEnvio {
    bandeja: string
    destinatarios: Destinatario[]
    texto?: string
    plantilla?: { nombre: string; idioma?: string; parametros?: string[] }
}

export interface DepsEnvio {
    cw: ChatwootApi
    sb: SupabaseClient
    almacen: Almacen
    usuarioId: string
}

interface Preparado {
    bandeja: { id: number; nombre: string; numero: string | null }
    plantilla: { name: string; category: string; language: string } | null
    destinatarios: {
        nombre: string | null
        telefono: string | null
        conversacion_id: number | null
        contacto_id: number | null
        mensaje: string
        parametros: string[]
        cliente_id: string | null
        deuda_id: string | null
        etapa: string | null
    }[]
}

type Fallo = { ok: false; motivo: string }

/** +E.164. Números de 10 dígitos (y 11 empezando por 1) se toman como de RD/NANP. */
export function telefonoE164(t: string): string | null {
    const d = t.replace(/\D/g, '')
    if (t.trim().startsWith('+') && d.length >= 8 && d.length <= 15) return `+${d}`
    if (d.length === 10) return `+1${d}`
    if (d.length === 11 && d.startsWith('1')) return `+${d}`
    return null
}

const comparable = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

function elegirBandeja(bandejas: Bandeja[], pedida: string): Bandeja | Fallo {
    const wa = bandejas.filter(b => b.channel_type === 'Channel::Whatsapp')
    const b = wa.find(x => String(x.id) === pedida.trim() || comparable(x.name) === comparable(pedida))
    return b ?? { ok: false, motivo: `Bandeja «${pedida}» no encontrada. Bandejas de WhatsApp: ${wa.map(x => `${x.name} (id ${x.id})`).join(', ')}.` }
}

/** Variables {{n}} del cuerpo; rechaza plantillas que piden algo más que texto en el cuerpo. */
function analizarPlantilla(p: PlantillaWhatsApp): { cuerpo: string; variables: number } | string {
    const comps = p.components ?? []
    const header = comps.find(c => c.type === 'HEADER')
    if (header && header.format && header.format !== 'TEXT') return `La plantilla «${p.name}» lleva cabecera ${header.format}; no se puede enviar desde aquí.`
    if (header?.text && /\{\{\d+\}\}/.test(header.text)) return `La plantilla «${p.name}» tiene variables en la cabecera; no se puede enviar desde aquí.`
    const botones = comps.find(c => c.type === 'BUTTONS')?.buttons ?? []
    if (botones.some(b => /\{\{\d+\}\}/.test(b.url ?? ''))) return `La plantilla «${p.name}» tiene un botón con variable; no se puede enviar desde aquí.`
    const cuerpo = comps.find(c => c.type === 'BODY')?.text ?? ''
    const nums = [...cuerpo.matchAll(/\{\{(\d+)\}\}/g)].map(m => Number(m[1]))
    return { cuerpo, variables: nums.length ? Math.max(...nums) : 0 }
}

const rellenar = (cuerpo: string, params: string[]) => cuerpo.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? '')

/** El cliente de cobros (activo) de ese teléfono y su cuenta activa más atrasada, para el registro. */
async function clienteCobros(sb: SupabaseClient, telefono: string | null) {
    const nada = { cliente_id: null, deuda_id: null, etapa: null }
    if (!telefono) return nada
    const { data } = await sb.rpc('buscar_clientes_por_telefono', { p_telefono: telefono })
    const cliente = ((data ?? []) as { id: string; activo: boolean }[]).find(c => c.activo)
    if (!cliente) return nada
    const { data: deudas } = await sb.from('deudas').select('id, etapa').eq('cliente_id', cliente.id).eq('estado', 'activo')
        .order('dias_atraso', { ascending: false }).limit(1)
    const d = ((deudas ?? []) as { id: string; etapa: string }[])[0]
    return { cliente_id: cliente.id, deuda_id: d?.id ?? null, etapa: d?.etapa ?? null }
}

export async function prepararEnvio(deps: DepsEnvio, p: PedidoEnvio) {
    if (!p.destinatarios.length) return { ok: false as const, motivo: 'Sin destinatarios.' }
    if (p.destinatarios.length > MAX_DESTINATARIOS) return { ok: false as const, motivo: `Como mucho ${MAX_DESTINATARIOS} destinatarios por envío.` }
    if (!!p.texto === !!p.plantilla) return { ok: false as const, motivo: 'Indica texto o plantilla (uno de los dos).' }

    const bandeja = elegirBandeja(await deps.cw.bandejas(), p.bandeja)
    if ('ok' in bandeja) return bandeja

    let plantilla: PlantillaWhatsApp | null = null
    let analisis: { cuerpo: string; variables: number } | null = null
    if (p.plantilla) {
        const idioma = p.plantilla.idioma
        plantilla = (bandeja.message_templates ?? []).find(t =>
            t.name === p.plantilla!.nombre && t.status === 'APPROVED' && (!idioma || t.language === idioma)) ?? null
        if (!plantilla) {
            const aprobadas = (bandeja.message_templates ?? []).filter(t => t.status === 'APPROVED').map(t => `${t.name} (${t.language})`)
            return { ok: false as const, motivo: `No hay plantilla aprobada «${p.plantilla.nombre}» en ${bandeja.name}. Aprobadas: ${aprobadas.join(', ') || 'ninguna'}.` }
        }
        const a = analizarPlantilla(plantilla)
        if (typeof a === 'string') return { ok: false as const, motivo: a }
        analisis = a
    }

    const problemas: string[] = []
    const vistos = new Set<string>()
    const destinatarios: Preparado['destinatarios'] = []

    for (const [i, d] of p.destinatarios.entries()) {
        const etiqueta = `#${i + 1}`
        let conv: Conversacion | null = null
        let telefono: string | null = null
        let contactoId: number | null = null
        let nombre = d.nombre ?? null

        if (d.conversacion_id) {
            try { conv = await deps.cw.conversacion(d.conversacion_id) } catch { problemas.push(`${etiqueta}: la conversación ${d.conversacion_id} no existe.`); continue }
            if (conv.inbox_id !== bandeja.id) { problemas.push(`${etiqueta}: la conversación ${conv.id} es de otra bandeja.`); continue }
            telefono = conv.meta?.sender?.phone_number ?? null
            contactoId = conv.meta?.sender?.id ?? null
            nombre ??= conv.meta?.sender?.name ?? null
        } else if (d.telefono) {
            telefono = telefonoE164(d.telefono)
            if (!telefono) { problemas.push(`${etiqueta}: número «${d.telefono}» no reconocido.`); continue }
            const digitos = telefono.slice(1)
            const contacto = (await deps.cw.buscarContactos(digitos)).find(c => (c.phone_number ?? '').replace(/\D/g, '') === digitos)
            if (contacto) {
                contactoId = contacto.id
                nombre ??= contacto.name ?? null
                const convs = (await deps.cw.conversacionesDeContacto(contacto.id)).filter(c => c.inbox_id === bandeja.id)
                conv = convs.sort((a, b) => (b.last_activity_at ?? 0) - (a.last_activity_at ?? 0))[0] ?? null
            }
        } else {
            problemas.push(`${etiqueta}: falta conversacion_id o telefono.`)
            continue
        }

        const clave = conv ? `c${conv.id}` : `t${telefono}`
        if (vistos.has(clave)) { problemas.push(`${etiqueta}: destinatario repetido.`); continue }
        vistos.add(clave)

        let mensaje: string
        let parametros: string[] = []
        if (p.texto) {
            if (!conv) { problemas.push(`${etiqueta}: ${telefono} no tiene conversación en ${bandeja.name}; solo se le puede escribir con plantilla.`); continue }
            if (!conv.can_reply) { problemas.push(`${etiqueta}: la conversación ${conv.id} está fuera de la ventana de 24 h; usa una plantilla.`); continue }
            mensaje = p.texto
        } else {
            parametros = d.parametros ?? p.plantilla?.parametros ?? []
            if (parametros.length !== analisis!.variables) {
                problemas.push(`${etiqueta}: la plantilla pide ${analisis!.variables} parámetro(s) y llegaron ${parametros.length}.`)
                continue
            }
            if (parametros.some(x => !String(x).trim())) { problemas.push(`${etiqueta}: hay parámetros vacíos.`); continue }
            mensaje = rellenar(analisis!.cuerpo, parametros)
        }

        destinatarios.push({
            nombre, telefono, conversacion_id: conv?.id ?? null, contacto_id: contactoId, mensaje, parametros,
            ...(await clienteCobros(deps.sb, telefono)),
        })
    }

    if (problemas.length) return { ok: false as const, motivo: `No se preparó el envío:\n${problemas.join('\n')}` }

    const preparado: Preparado = {
        bandeja: { id: bandeja.id, nombre: bandeja.name, numero: bandeja.phone_number ?? null },
        plantilla: plantilla ? { name: plantilla.name, category: plantilla.category, language: plantilla.language } : null,
        destinatarios,
    }
    const id = deps.almacen.guardarVista(deps.usuarioId, preparado)
    return {
        ok: true as const,
        vista_previa_id: id,
        vence_en_minutos: 15,
        bandeja: preparado.bandeja,
        tipo: plantilla ? `plantilla ${plantilla.name}` : 'texto libre',
        total: destinatarios.length,
        destinatarios: destinatarios.map(d => ({
            nombre: d.nombre, telefono: d.telefono, conversacion: d.conversacion_id ?? 'nueva',
            cliente_de_cobros: Boolean(d.cliente_id), mensaje: d.mensaje,
        })),
        siguiente_paso: 'Muestra esto al dueño. Solo si lo confirma, llama a enviar_whatsapp con este vista_previa_id.',
    }
}

export async function enviarPreparado(deps: DepsEnvio, a: { vista_previa_id: string }) {
    const p = deps.almacen.tomarVista<Preparado>(a.vista_previa_id, deps.usuarioId)
    if (!p) return { ok: false as const, motivo: 'Vista previa inexistente, vencida (15 min) o ya enviada. Prepara el envío de nuevo.' }

    const resultados: { telefono: string | null; ok: boolean; conversacion_id?: number; error?: string }[] = []
    for (const d of p.destinatarios) {
        const mensaje: MensajeSaliente = p.plantilla
            ? { content: d.mensaje, template_params: { ...p.plantilla, processed_params: { body: Object.fromEntries(d.parametros.map((v, i) => [String(i + 1), v])) } } }
            : { content: d.mensaje }
        let conversacionId = d.conversacion_id
        let respuesta: unknown = null
        let error: string | undefined
        try {
            if (conversacionId) {
                respuesta = await deps.cw.enviarMensaje(conversacionId, mensaje)
            } else {
                const contactoId = d.contacto_id ?? (await deps.cw.crearContacto({ name: d.nombre || d.telefono!, phone_number: d.telefono! })).id
                const conv = await deps.cw.crearConversacion({ inbox_id: p.bandeja.id, contact_id: contactoId, message: mensaje })
                conversacionId = conv.id
                respuesta = conv
            }
        } catch (e) {
            error = (e as Error).message
        }
        resultados.push({ telefono: d.telefono, ok: !error, ...(conversacionId ? { conversacion_id: conversacionId } : {}), ...(error ? { error } : {}) })

        if (d.cliente_id && d.deuda_id) {
            await deps.sb.from('envios_log').insert({
                deuda_id: d.deuda_id, cliente_id: d.cliente_id, etapa: d.etapa ?? 'preventivo',
                mensaje_enviado: d.mensaje, tipo_destino: 'cliente', estado: error ? 'error' : 'enviado',
                respuesta_body: (error ?? JSON.stringify(respuesta)).slice(0, 2000),
                enviado_por: 'manual', agente_id: deps.usuarioId,
                payload: { origen: 'mcp', bandeja: p.bandeja.nombre, numero_origen: p.bandeja.numero, conversacion_id: conversacionId, plantilla: p.plantilla?.name ?? null },
            })
        }
    }
    const enviados = resultados.filter(r => r.ok).length
    return { ok: true as const, enviados, fallidos: resultados.length - enviados, resultados }
}
