/**
 * Cliente mínimo de la API de Chatwoot con el token de acceso del dueño
 * (`CHATWOOT_API_TOKEN`, de su perfil): lo que haga queda a su nombre.
 */
export interface Bandeja {
    id: number
    name: string
    channel_type: string
    phone_number?: string | null
    message_templates?: PlantillaWhatsApp[]
}

export interface PlantillaWhatsApp {
    name: string
    language: string
    status: string
    category: string
    components?: { type: string; format?: string; text?: string; buttons?: { type: string; url?: string; text?: string }[] }[]
}

export interface Conversacion {
    id: number
    inbox_id: number
    status?: string
    can_reply?: boolean
    meta?: { sender?: { id: number; name?: string; phone_number?: string | null }; assignee?: { id: number; name?: string } | null }
    labels?: string[]
    last_activity_at?: number
}

export interface MensajeSaliente {
    content: string
    template_params?: { name: string; category: string; language: string; processed_params: { body: Record<string, string> } }
}

export type ChatwootApi = ReturnType<typeof crearChatwootApi>

export function crearChatwootApi(cfg: { url: string; cuentaId: number; token: string }, f: typeof fetch = fetch) {
    const base = `${cfg.url.replace(/\/+$/, '')}/api/v1/accounts/${cfg.cuentaId}`

    async function pedir<T>(metodo: string, ruta: string, cuerpo?: unknown, query?: Record<string, string | number | undefined | string[]>): Promise<T> {
        const url = new URL(base + ruta)
        for (const [k, v] of Object.entries(query ?? {})) {
            if (v === undefined) continue
            if (Array.isArray(v)) v.forEach(x => url.searchParams.append(`${k}[]`, x))
            else url.searchParams.set(k, String(v))
        }
        const r = await f(url, {
            method: metodo,
            headers: { api_access_token: cfg.token, 'content-type': 'application/json' },
            body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
            signal: AbortSignal.timeout(15_000),
        })
        const textoR = await r.text()
        if (!r.ok) throw new Error(`Chatwoot ${metodo} ${ruta}: ${r.status} ${textoR.slice(0, 300)}`)
        return (textoR ? JSON.parse(textoR) : null) as T
    }
    const lista = <T>(r: unknown): T[] => {
        const x = r as { payload?: unknown; data?: { payload?: unknown } } | unknown[] | null
        if (Array.isArray(x)) return x as T[]
        const p = x?.payload ?? x?.data?.payload
        return (Array.isArray(p) ? p : []) as T[]
    }

    return {
        bandejas: async () => lista<Bandeja>(await pedir('GET', '/inboxes')),
        agentes: async () => lista<{ id: number; name: string; email: string; role: string; availability_status?: string }>(await pedir('GET', '/agents')),
        equipos: async () => lista<{ id: number; name: string }>(await pedir('GET', '/teams')),
        etiquetas: async () => lista<{ id: number; title: string }>(await pedir('GET', '/labels')),

        conversaciones: async (q: { status?: string; inbox_id?: number; assignee_type?: string; labels?: string[]; q?: string; page?: number }) =>
            lista<Conversacion>(await pedir('GET', '/conversations', undefined, q)),
        conversacion: (id: number) => pedir<Conversacion>('GET', `/conversations/${id}`),
        mensajes: async (id: number) => lista<Record<string, unknown>>(await pedir('GET', `/conversations/${id}/messages`)),

        buscarContactos: async (q: string) => lista<{ id: number; name?: string; phone_number?: string | null; email?: string | null }>(
            await pedir('GET', '/contacts/search', undefined, { q })),
        conversacionesDeContacto: async (contactoId: number) => lista<Conversacion>(await pedir('GET', `/contacts/${contactoId}/conversations`)),
        crearContacto: async (c: { name: string; phone_number: string }) => {
            const r = await pedir<{ payload?: { contact?: { id: number } } & { id?: number } }>('POST', '/contacts', c)
            const id = r?.payload?.contact?.id ?? r?.payload?.id
            if (!id) throw new Error('Chatwoot no devolvió el contacto creado')
            return { id }
        },
        crearConversacion: (c: { inbox_id: number; contact_id: number; message: MensajeSaliente }) =>
            pedir<{ id: number }>('POST', '/conversations', c),
        enviarMensaje: (conversacionId: number, m: MensajeSaliente) =>
            pedir<{ id: number }>('POST', `/conversations/${conversacionId}/messages`, { ...m, message_type: 'outgoing' }),

        nota: (conversacionId: number, contenido: string) =>
            pedir<{ id: number }>('POST', `/conversations/${conversacionId}/messages`, { content: contenido, message_type: 'outgoing', private: true }),
        asignar: (conversacionId: number, a: { assignee_id?: number; team_id?: number }) =>
            pedir('POST', `/conversations/${conversacionId}/assignments`, a),
        etiquetar: (conversacionId: number, labels: string[]) =>
            pedir('POST', `/conversations/${conversacionId}/labels`, { labels }),
        cambiarEstado: (conversacionId: number, status: 'open' | 'resolved' | 'pending' | 'snoozed') =>
            pedir('POST', `/conversations/${conversacionId}/toggle_status`, { status }),
    }
}
