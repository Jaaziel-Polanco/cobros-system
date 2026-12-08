/**
 * Quién puede mostrar la app dentro de un iframe.
 *
 * Desde que la app se abre dentro de Chatwoot hay que permitirlo, pero solo
 * a Chatwoot: sin esta cabecera cualquier página podía enmarcarla y hacer
 * clics engañosos con la sesión del agente. `chatwootUrl` es la variable
 * `CHATWOOT_URL` del servidor; si falta o no es válida, solo la propia app.
 */
export function politicaMarco(chatwootUrl: string | undefined): string {
    const base = "frame-ancestors 'self'"
    if (!chatwootUrl) return base
    try {
        const url = new URL(chatwootUrl)
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return base
        return `${base} ${url.origin}`
    } catch {
        return base
    }
}
