/**
 * El servicio de punta a punta por HTTP, como lo usa Claude: descubrimiento,
 * registro dinámico, autorización con PKCE, canje del código, llamada a /mcp.
 * Solo Supabase va con un doble.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { crearAlmacen } from './almacen'
import { crearProveedor } from './oauth'
import { crearApp } from './servidor'
import { crearDoble } from './prueba/supabase-doble'

let base = ''
let servidor: Server
let conSesion: boolean | 'caida' = true
const REDIRECT = 'http://localhost:9999/cb'

beforeAll(async () => {
    const almacen = crearAlmacen(':memory:')
    const proveedor = crearProveedor({
        almacen, secreto: 'secreto-de-prueba-largo-1234567890', rutaConectar: '/conectar',
        iniciarSesion: async (e, c) => (e === 'dueno@x.com' && c === 'bien' ? { ok: true, usuarioId: 'u1' } : { ok: false, motivo: 'Correo o contraseña incorrectos.' }),
        comprobarUsuario: async () => true,
    })
    const sb = Object.assign(crearDoble().sb, {
        auth: {
            getSession: async () => conSesion === 'caida'
                ? { data: { session: null }, error: Object.assign(new Error('fetch failed'), { name: 'AuthRetryableFetchError', status: 0 }) }
                : { data: { session: conSesion ? { access_token: 'x' } : null }, error: null },
        },
    })
    // El puerto se conoce al escuchar; la URL pública se fija antes con un puerto reservado.
    const tmp = (await import('node:net')).createServer()
    await new Promise<void>(r => tmp.listen(0, '127.0.0.1', r))
    const puerto = (tmp.address() as AddressInfo).port
    await new Promise<void>(r => tmp.close(() => r()))
    base = `http://localhost:${puerto}`
    const app = crearApp({ urlPublica: base, almacen, proveedor, sesiones: { clientePara: () => sb as never, olvidar: () => {} }, cw: null })
    await new Promise<void>(r => { servidor = app.listen(puerto, '127.0.0.1', () => r()) })
})
afterAll(() => { servidor?.close() })

const form = (o: Record<string, string>) => new URLSearchParams(o)

async function autorizar() {
    const reg = await (await fetch(`${base}/register`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], client_name: 'prueba' }),
    })).json() as { client_id: string }
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz' })
    const pagina = await (await fetch(`${base}/authorize?${q}`)).text()
    const solicitud = /name="solicitud" value="([^"]+)"/.exec(pagina)![1].replace(/&#61;/g, '=')
    const r = await fetch(`${base}/conectar`, { method: 'POST', body: form({ solicitud, email: 'dueno@x.com', clave: 'bien' }), redirect: 'manual' })
    const destino = new URL(r.headers.get('location')!)
    return { clientId: reg.client_id, verifier, code: destino.searchParams.get('code')!, state: destino.searchParams.get('state') }
}

const canjear = (a: { clientId: string; code: string }, verifier: string) => fetch(`${base}/token`, {
    method: 'POST', body: form({ grant_type: 'authorization_code', client_id: a.clientId, code: a.code, code_verifier: verifier, redirect_uri: REDIRECT }),
})

const listar = (token: string) => fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
})

describe('servicio MCP por HTTP', () => {
    it('Supabase caído: 503 y la conexión sigue valiendo cuando vuelve', async () => {
        const a = await autorizar()
        const { access_token } = await (await canjear(a, a.verifier)).json() as { access_token: string }
        conSesion = 'caida'
        try {
            expect((await listar(access_token)).status).toBe(503)
        } finally { conSesion = true }
        expect((await listar(access_token)).status).toBe(200)
    })

    it('no registra clientes que devuelven el código a otro sitio', async () => {
        const r = await fetch(`${base}/register`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ redirect_uris: ['https://evil.com/cb'], token_endpoint_auth_method: 'none', client_name: 'x' }),
        })
        expect(r.status).toBe(400)
    })

    it('las respuestas de /conectar no se pueden enmarcar', async () => {
        const r = await fetch(`${base}/conectar`, { method: 'POST', body: form({ solicitud: 'x.y', email: 'a@b.c', clave: 'z' }) })
        expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    })

    it('el formulario deja que el navegador vuelva a Claude tras enviarlo (form-action incluye el redirect)', async () => {
        // Chrome aplica form-action también a la redirección que sigue al envío:
        // con solo 'self' la vuelta a claude.ai se bloquea y la conexión se queda colgada.
        const reg = await (await fetch(`${base}/register`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', client_name: 'prueba' }),
        })).json() as { client_id: string }
        const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: 'a'.repeat(43), code_challenge_method: 'S256' })
        const r = await fetch(`${base}/authorize?${q}`)
        const formAction = (csp: string | null) => /form-action ([^;]*)/.exec(csp ?? '')?.[1] ?? ''
        expect(formAction(r.headers.get('content-security-policy'))).toContain('http://localhost:9999')
        expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")

        // Con la contraseña mal se vuelve a pintar el formulario: también debe poder volver.
        const solicitud = /name="solicitud" value="([^"]+)"/.exec(await r.text())![1].replace(/&#61;/g, '=')
        const mal = await fetch(`${base}/conectar`, { method: 'POST', body: form({ solicitud, email: 'dueno@x.com', clave: 'mal' }) })
        expect(mal.status).toBe(200)
        expect(formAction(mal.headers.get('content-security-policy'))).toContain('http://localhost:9999')
    })

    it('publica los metadatos OAuth del servidor y del recurso', async () => {
        const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json() as Record<string, unknown>
        expect(as).toMatchObject({ authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register` })
        expect(as.code_challenge_methods_supported).toContain('S256')
        const pr = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json() as Record<string, unknown>
        expect(pr.resource).toBe(`${base}/mcp`)
    })

    it('/mcp sin token: 401 que dice dónde autorizarse', async () => {
        const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
        expect(r.status).toBe(401)
        expect(r.headers.get('www-authenticate')).toContain('resource_metadata=')
    })

    it('PKCE: con otro verifier no da tokens; con el bueno sí, y una sola vez', async () => {
        const a = await autorizar()
        expect(a.state).toBe('xyz')

        expect((await canjear(a, randomBytes(32).toString('base64url'))).status).toBe(400)
        const ok = await canjear(a, a.verifier)
        expect(ok.status).toBe(200)
        expect((await ok.json() as { access_token?: string }).access_token).toBeTruthy()
        expect((await canjear(a, a.verifier)).status).toBe(400)
    })

    it('con el token, las herramientas de cobros están disponibles', async () => {
        const a = await autorizar()
        const { access_token } = await (await canjear(a, a.verifier)).json() as { access_token: string }

        const client = new Client({ name: 'prueba', version: '0' })
        await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${access_token}` } } }))
        const nombres = (await client.listTools()).tools.map(t => t.name)
        await client.close()

        expect(nombres).toContain('resumen_cartera')
        expect(nombres).not.toContain('preparar_whatsapp')
    })

    it('si la sesión de cobros ya no existe, pide volver a conectar en vez de responder vacío', async () => {
        const a = await autorizar()
        const { access_token } = await (await canjear(a, a.verifier)).json() as { access_token: string }
        conSesion = false
        try {
            const r = await fetch(`${base}/mcp`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${access_token}` },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
            })
            expect(r.status).toBe(401)
        } finally {
            conSesion = true
        }
    })
})
