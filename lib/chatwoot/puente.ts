/**
 * Lado de la app del puente con Chatwoot (se usa en el navegador).
 *
 * La app vive en un iframe dentro de Chatwoot. El script del menú lateral
 * (public/chatwoot-sidebar.js), que corre en la página de Chatwoot, responde
 * a `cobros:hola` con la sesión de Chatwoot del agente; con ella la app abre
 * la sesión de cobros (POST /api/chatwoot/sso).
 */
import { esSesionChatwoot, type SesionChatwoot } from './sso'

/**
 * Solo rutas internas; cualquier otra cosa lleva al dashboard. Se rechazan
 * caracteres de control, espacios y "\": el navegador quita tabs y saltos
 * de línea al leer la URL, y `/<tab>/evil.com` acabaría en `//evil.com`.
 */
export function destinoSeguro(destino: string | null | undefined): string {
    if (!destino || !destino.startsWith('/') || destino.startsWith('//') || /[\x00-\x20\x7f\\]/.test(destino)) {
        return '/dashboard'
    }
    return destino
}

export function pedirSesionChatwoot(
    origenChatwoot: string,
    ventana: Window = window,
    ms = 4000,
): Promise<SesionChatwoot | null> {
    return new Promise(resolve => {
        const terminar = (valor: SesionChatwoot | null) => {
            clearTimeout(plazo)
            ventana.removeEventListener('message', oir)
            resolve(valor)
        }
        const oir = (e: MessageEvent) => {
            if (e.origin !== origenChatwoot) return
            const d = e.data as { tipo?: unknown; sesion?: unknown } | null
            if (!d || d.tipo !== 'cobros:puente' || !esSesionChatwoot(d.sesion)) return
            terminar(d.sesion)
        }
        const plazo = setTimeout(() => terminar(null), ms)
        ventana.addEventListener('message', oir)
        ventana.parent.postMessage({ tipo: 'cobros:hola' }, origenChatwoot)
    })
}

export type ResultadoEntrada = 'ok' | 'sin_acceso' | 'sin_chatwoot' | 'error'

/**
 * Asegura la sesión de cobros del agente que está en Chatwoot. Si en el
 * iframe quedó la sesión de cobros de otro agente (otro entró antes en el
 * mismo navegador), no se reutiliza: se entra con la del agente actual.
 */
export async function entrarConChatwoot(origenChatwoot: string, ventana: Window = window): Promise<ResultadoEntrada> {
    try {
        const sesion = await pedirSesionChatwoot(origenChatwoot, ventana)
        if (!sesion) return 'sin_chatwoot'

        const yaDentro = await fetch('/api/chatwoot/sesion', { cache: 'no-store' })
        if (yaDentro.ok) {
            const d = await yaDentro.json().catch(() => null) as { usuario?: { email?: string | null } | null } | null
            const correo = d?.usuario?.email?.trim().toLowerCase()
            if (correo && correo === sesion.uid.trim().toLowerCase()) return 'ok'
        }

        const r = await fetch('/api/chatwoot/sso', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sesion }),
        })
        if (r.ok) return 'ok'
        if (r.status === 403) return 'sin_acceso'
        return 'error'
    } catch {
        return 'error'
    }
}
