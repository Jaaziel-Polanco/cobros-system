/**
 * Entrar a cobros con la sesión de Chatwoot.
 *
 * Dentro de Chatwoot, el script del menú lateral le pasa a la app (por
 * `postMessage`) la sesión del agente que guarda Chatwoot en su cookie
 * `cw_d_session_info`. Aquí se comprueba con el propio Chatwoot
 * (`GET /api/v1/profile`) a quién pertenece y que sea de la cuenta del
 * negocio. Esos tokens solo se usan para esa pregunta: no se guardan ni se
 * escriben en ningún log.
 */

export interface SesionChatwoot {
    'access-token': string
    client: string
    uid: string
    expiry?: string
    'token-type'?: string
}

const MAX_CAMPO = 512

function texto(v: unknown, obligatorio: boolean): boolean {
    if (v === undefined) return !obligatorio
    return typeof v === 'string' && v.length > 0 && v.length <= MAX_CAMPO
}

export function esSesionChatwoot(x: unknown): x is SesionChatwoot {
    if (!x || typeof x !== 'object') return false
    const s = x as Record<string, unknown>
    return texto(s['access-token'], true) && texto(s.client, true) && texto(s.uid, true)
        && texto(s.expiry, false) && texto(s['token-type'], false)
}

export type ResultadoVerificacion =
    | { ok: true; email: string }
    | { ok: false; motivo: 'sesion_invalida' | 'otra_cuenta' | 'error_chatwoot' }

export async function verificarSesionChatwoot(
    sesion: SesionChatwoot,
    cfg: { url: string; cuentaId: number },
    f: typeof fetch = fetch,
): Promise<ResultadoVerificacion> {
    let r: Response
    try {
        r = await f(`${cfg.url.replace(/\/+$/, '')}/api/v1/profile`, {
            headers: {
                'access-token': sesion['access-token'],
                client: sesion.client,
                uid: sesion.uid,
                'token-type': sesion['token-type'] ?? 'Bearer',
                ...(sesion.expiry ? { expiry: sesion.expiry } : {}),
            },
            cache: 'no-store',
            signal: AbortSignal.timeout(5000),
        })
    } catch {
        return { ok: false, motivo: 'error_chatwoot' }
    }
    if (r.status === 401 || r.status === 403) return { ok: false, motivo: 'sesion_invalida' }
    if (!r.ok) return { ok: false, motivo: 'error_chatwoot' }

    let perfil: { email?: unknown; accounts?: unknown }
    try {
        perfil = await r.json()
    } catch {
        return { ok: false, motivo: 'error_chatwoot' }
    }
    const email = typeof perfil.email === 'string' ? perfil.email.trim().toLowerCase() : ''
    if (!email) return { ok: false, motivo: 'sesion_invalida' }

    const cuentas = Array.isArray(perfil.accounts) ? perfil.accounts : []
    const esDeLaCuenta = cuentas.some(c => Number((c as { id?: unknown })?.id) === cfg.cuentaId)
    if (!esDeLaCuenta) return { ok: false, motivo: 'otra_cuenta' }

    return { ok: true, email }
}

/** `CHATWOOT_URL` y `CHATWOOT_ACCOUNT_ID` del servidor, o null si faltan. */
export function configChatwoot(): { url: string; cuentaId: number } | null {
    const url = process.env.CHATWOOT_URL?.trim()
    const cuentaId = Number(process.env.CHATWOOT_ACCOUNT_ID)
    if (!url || !Number.isInteger(cuentaId) || cuentaId <= 0) return null
    try {
        return { url: new URL(url).origin, cuentaId }
    } catch {
        return null
    }
}

/**
 * Cupo de intentos fallidos de verificación para una sesión de Chatwoot:
 * por correo de Chatwoot (el `uid` que trae) y por IP si hay proxy de
 * confianza. Solo los fallos lo gastan, así que un atacante no puede dejar
 * sin entrada a todo el equipo, ni el equipo bloquearse al entrar a la vez.
 */
export const CUPO_FALLOS_CHATWOOT = { limite: 20, ventanaMs: 10 * 60_000 }
export const claveFallosChatwoot = (ruta: string, sesion: SesionChatwoot, ip: string) =>
    `chatwoot-${ruta}:${ip}:${sesion.uid.trim().toLowerCase()}`
