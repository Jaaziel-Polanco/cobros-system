import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Response } from 'express'
import type { AuthorizationParams, OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js'
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js'
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js'
import type { OAuthClientInformationFull, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { InvalidClientMetadataError, InvalidGrantError, InvalidTokenError, ServerError } from '@modelcontextprotocol/sdk/server/auth/errors.js'
import type { Almacen } from './almacen.js'

/**
 * Servidor de autorización OAuth 2.1 del MCP (el SDK pone las rutas,
 * descubrimiento, registro dinámico y la comprobación de PKCE; aquí va el
 * estado y el inicio de sesión).
 *
 * `authorize` pinta el formulario «Conectar con Inversiones Cordero» con la
 * solicitud firmada (HMAC con MCP_SECRET): al enviarlo no se puede cambiar a
 * dónde vuelve el código ni el reto PKCE.
 */
export type ResultadoInicio = { ok: true; usuarioId: string } | { ok: false; motivo: string }

export interface OpcionesProveedor {
    almacen: Almacen
    /** Valida correo y contraseña de cobros y guarda la sesión de Supabase. */
    iniciarSesion(email: string, clave: string): Promise<ResultadoInicio>
    /** ¿Sigue pudiendo usar el MCP? (admin, activo, en la lista). Lanza si no se puede saber (Supabase caído). */
    comprobarUsuario(usuarioId: string): Promise<boolean>
    secreto: string
    rutaConectar: string
}

interface Solicitud {
    clientId: string
    redirectUri: string
    challenge: string
    state?: string
    resource?: string
    vence: number
}

export type ResultadoConectar =
    | { tipo: 'redirigir'; url: string }
    | { tipo: 'formulario'; html: string; csp: string }
    | { tipo: 'error'; mensaje: string }

const VIGENCIA_FORMULARIO = 15 * 60_000

/**
 * A dónde puede volver el código: Claude (web/escritorio) o esta misma
 * máquina (clientes locales). Sin esto, cualquiera registraría un cliente
 * que vuelve a su sitio y le mandaría al dueño un enlace para «conectar».
 */
const HOSTS_CLAUDE = new Set(['claude.ai', 'claude.com'])
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
export function redirectPermitida(uri: string): boolean {
    let u: URL
    try { u = new URL(uri) } catch { return false }
    if (u.username || u.password) return false
    if (u.protocol === 'https:') return HOSTS_CLAUDE.has(u.hostname) || LOOPBACK.has(u.hostname)
    if (u.protocol === 'http:') return LOOPBACK.has(u.hostname)
    return false
}

/**
 * CSP de la pantalla de conexión. Chrome aplica form-action también a la
 * redirección que sigue al envío del formulario: además de 'self' hay que
 * permitir el origen del redirect (ya validado por redirectPermitida).
 */
export function cspFormulario(redirectUri?: string): string {
    let destino = ''
    try { if (redirectUri) destino = ' ' + new URL(redirectUri).origin } catch { /* sin destino extra */ }
    return `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${destino}; frame-ancestors 'none'`
}

const escapar = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

interface Quien { nombre: string; destino: string }
const quienDe = (cliente: OAuthClientInformationFull | undefined, redirectUri: string): Quien => {
    let destino = redirectUri
    try { destino = new URL(redirectUri).host } catch { /* queda la URI tal cual */ }
    return { nombre: cliente?.client_name?.trim() || 'Una aplicación sin nombre', destino }
}

function formulario(rutaConectar: string, solicitud: string, quien: Quien, error?: string, email = ''): string {
    return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Conectar con Inversiones Cordero</title>
<style>body{font-family:system-ui,sans-serif;background:#0a0a0a;color:#eee;display:grid;place-items:center;min-height:100vh;margin:0}
form{background:#171717;padding:2rem;border-radius:12px;width:min(360px,90vw);display:grid;gap:.75rem}
input,button{font:inherit;padding:.6rem .7rem;border-radius:8px;border:1px solid #333;background:#0a0a0a;color:#eee}
button{background:#10b981;color:#04110c;border:0;font-weight:600;cursor:pointer}p{margin:0;font-size:.9rem;color:#aaa}.e{color:#f87171}</style></head>
<body><form method="post" action="${escapar(rutaConectar)}">
<h1 style="margin:0 0 .25rem;font-size:1.2rem">Conectar con Inversiones Cordero</h1>
<p><strong style="color:#eee">${escapar(quien.nombre)}</strong> (vuelve a <strong style="color:#eee">${escapar(quien.destino)}</strong>) pide acceso a tus cuentas por cobrar y a Chatwoot, con permiso para hacer cambios a tu nombre.</p>
<p>Si no acabas de pedir esto desde Claude, cierra esta página.</p>
${error ? `<p class="e">${escapar(error)}</p>` : ''}
<input type="hidden" name="solicitud" value="${escapar(solicitud)}">
<input name="email" type="email" placeholder="Correo" autocomplete="username" required value="${escapar(email)}">
<input name="clave" type="password" placeholder="Contraseña" autocomplete="current-password" required>
<button type="submit">Conectar</button></form></body></html>`
}

export function crearProveedor(o: OpcionesProveedor): OAuthServerProvider & {
    conectar(datos: { solicitud?: string; email?: string; clave?: string }): Promise<ResultadoConectar>
} {
    const sellar = (datos: string) => createHmac('sha256', o.secreto).update(datos).digest('base64url')

    const firmar = (s: Solicitud) => {
        const datos = Buffer.from(JSON.stringify(s)).toString('base64url')
        return `${datos}.${sellar(datos)}`
    }
    const abrir = (firmada: string): Solicitud | null => {
        const [datos, sello] = firmada.split('.')
        if (!datos || !sello) return null
        const esperado = Buffer.from(sellar(datos))
        const recibido = Buffer.from(sello)
        if (esperado.length !== recibido.length || !timingSafeEqual(esperado, recibido)) return null
        try {
            const s = JSON.parse(Buffer.from(datos, 'base64url').toString()) as Solicitud
            return s.vence > Date.now() ? s : null
        } catch {
            return null
        }
    }

    const clientsStore: OAuthRegisteredClientsStore = {
        getClient: id => o.almacen.leerCliente(id) as OAuthClientInformationFull | undefined,
        registerClient: c => {
            const uris = (c as { redirect_uris?: unknown }).redirect_uris
            if (!Array.isArray(uris) || !uris.length || !uris.every(u => typeof u === 'string' && redirectPermitida(u))) {
                throw new InvalidClientMetadataError('redirect_uris no permitidas: solo Claude (https://claude.ai, https://claude.com) o esta máquina (localhost)')
            }
            const completo = c as OAuthClientInformationFull
            o.almacen.guardarCliente(completo as unknown as { client_id: string })
            return completo
        },
    }

    return {
        get clientsStore() { return clientsStore },

        async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response) {
            const solicitud = firmar({
                clientId: client.client_id,
                redirectUri: params.redirectUri,
                challenge: params.codeChallenge,
                state: params.state,
                resource: params.resource?.href,
                vence: Date.now() + VIGENCIA_FORMULARIO,
            })
            res.setHeader('Cache-Control', 'no-store')
            res.setHeader('Content-Security-Policy', cspFormulario(params.redirectUri))
            res.status(200).send(formulario(o.rutaConectar, solicitud, quienDe(client, params.redirectUri)))
        },

        async conectar({ solicitud = '', email = '', clave = '' }) {
            const s = abrir(solicitud)
            const cliente = s ? o.almacen.leerCliente(s.clientId) as OAuthClientInformationFull | undefined : undefined
            if (!s || !cliente) {
                return { tipo: 'error', mensaje: 'La solicitud venció o no es válida. Vuelve a conectar desde Claude.' }
            }
            const r = await o.iniciarSesion(email.trim().toLowerCase(), clave)
            if (!r.ok) return { tipo: 'formulario', html: formulario(o.rutaConectar, solicitud, quienDe(cliente, s.redirectUri), r.motivo, email), csp: cspFormulario(s.redirectUri) }

            const code = o.almacen.crearCodigo({
                clientId: s.clientId, usuarioId: r.usuarioId, challenge: s.challenge,
                redirectUri: s.redirectUri, resource: s.resource ?? null,
            })
            const url = new URL(s.redirectUri)
            url.searchParams.set('code', code)
            if (s.state !== undefined) url.searchParams.set('state', s.state)
            return { tipo: 'redirigir', url: url.href }
        },

        async challengeForAuthorizationCode(client, code) {
            const c = o.almacen.leerCodigo(code)
            if (!c || c.clientId !== client.client_id) throw new InvalidGrantError('Código inválido o vencido')
            return c.challenge
        },

        async exchangeAuthorizationCode(client, code, _verifier, redirectUri): Promise<OAuthTokens> {
            const c = o.almacen.tomarCodigo(code, client.client_id)
            if (!c) throw new InvalidGrantError('Código inválido, vencido o ya usado')
            if (redirectUri !== undefined && redirectUri !== c.redirectUri) throw new InvalidGrantError('redirect_uri no coincide')
            return o.almacen.emitirTokens(client.client_id, c.usuarioId, c.resource)
        },

        async exchangeRefreshToken(client, refreshToken): Promise<OAuthTokens> {
            // Primero se comprueba (sin gastar el token): si Supabase no responde,
            // el cliente reintenta con el mismo token en vez de quedar desconectado.
            const visto = o.almacen.leerRefresco(refreshToken, client.client_id)
            if (!visto) throw new InvalidGrantError('Token de refresco inválido')
            let sigue: boolean
            try {
                sigue = await o.comprobarUsuario(visto.usuarioId)
            } catch (e) {
                console.error('[mcp] no se pudo comprobar al usuario:', (e as Error).message)
                throw new ServerError('No se pudo comprobar el acceso; intenta de nuevo en un momento')
            }
            if (!sigue) {
                o.almacen.revocarUsuario(visto.usuarioId)
                throw new InvalidGrantError('El usuario ya no tiene acceso al MCP')
            }
            const r = o.almacen.tomarRefresco(refreshToken, client.client_id)
            if (!r) throw new InvalidGrantError('Token de refresco inválido')
            return o.almacen.emitirTokens(client.client_id, r.usuarioId, r.resource)
        },

        async verifyAccessToken(token): Promise<AuthInfo> {
            const a = o.almacen.leerAcceso(token)
            if (!a) throw new InvalidTokenError('Token inválido o vencido')
            return {
                token,
                clientId: a.clientId,
                scopes: [],
                expiresAt: Math.floor(a.expira / 1000),
                ...(a.resource ? { resource: new URL(a.resource) } : {}),
                extra: { usuarioId: a.usuarioId },
            }
        },

        async revokeToken(_client, { token }) {
            o.almacen.revocarToken(token)
        },
    }
}
