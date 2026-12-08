/**
 * Contexto de la conversación abierta en Chatwoot.
 *
 * Una "Dashboard App" de Chatwoot pide el contexto con
 * `chatwoot-dashboard-app:fetch-info` y Chatwoot responde con un mensaje
 * cuyo `data` es un texto JSON `{ event: 'appContext', data: { contact,
 * conversation, currentAgent } }`.
 */
export interface ContextoChatwoot {
    telefono: string | null
    contacto: string | null
    conversacionId: number | null
}

export function leerContextoChatwoot(data: unknown): ContextoChatwoot | null {
    if (typeof data !== 'string') return null
    let msg: { event?: unknown; data?: unknown }
    try {
        msg = JSON.parse(data)
    } catch {
        return null
    }
    if (!msg || msg.event !== 'appContext' || !msg.data || typeof msg.data !== 'object') return null
    const d = msg.data as { contact?: Record<string, unknown>; conversation?: Record<string, unknown> }
    const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
    const id = Number(d.conversation?.id)
    return {
        telefono: texto(d.contact?.phone_number),
        contacto: texto(d.contact?.name),
        conversacionId: Number.isInteger(id) && id > 0 ? id : null,
    }
}
