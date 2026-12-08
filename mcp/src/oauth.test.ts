import { describe, it, expect, vi } from 'vitest'
import { crearAlmacen } from './almacen'
import { crearProveedor } from './oauth'
import { InvalidGrantError } from '@modelcontextprotocol/sdk/server/auth/errors.js'

const cliente: { client_id: string; redirect_uris: string[]; client_name?: string } = { client_id: 'c1', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }
const params = { codeChallenge: 'reto', redirectUri: cliente.redirect_uris[0], state: 'st-1' }

function montar(opciones: { usuarioValido?: boolean } = {}) {
    const almacen = crearAlmacen(':memory:')
    almacen.guardarCliente(cliente)
    const iniciarSesion = vi.fn(async (email: string, clave: string) =>
        email === 'dueno@x.com' && clave === 'bien' ? { ok: true as const, usuarioId: 'u1' } : { ok: false as const, motivo: 'Correo o contraseña incorrectos.' })
    const comprobarUsuario = vi.fn(async () => opciones.usuarioValido ?? true)
    const proveedor = crearProveedor({ almacen, iniciarSesion, comprobarUsuario, secreto: 'secreto-de-prueba-largo-123456', rutaConectar: '/conectar' })
    return { almacen, proveedor, iniciarSesion, comprobarUsuario }
}

/** Lo que pinta `authorize`: el formulario con la solicitud firmada. */
async function pedirAutorizacion(proveedor: ReturnType<typeof montar>['proveedor']) {
    let html = ''
    const res = { setHeader: () => res, status: () => res, send: (h: string) => { html = h; return res }, type: () => res }
    await proveedor.authorize(cliente as never, params, res as never)
    const firma = /name="solicitud" value="([^"]+)"/.exec(html)?.[1]
    return { html, firma: firma! }
}

describe('proveedor OAuth', () => {
    it('authorize pinta el formulario de conexión con la solicitud firmada', async () => {
        const { proveedor } = montar()
        const { html, firma } = await pedirAutorizacion(proveedor)

        expect(html).toContain('Conectar con Inversiones Cordero')
        expect(firma).toBeTruthy()
    })

    it('con credenciales correctas redirige a Claude con código y state', async () => {
        const { proveedor } = montar()
        const { firma } = await pedirAutorizacion(proveedor)

        const r = await proveedor.conectar({ solicitud: firma, email: 'dueno@x.com', clave: 'bien' })

        expect(r.tipo).toBe('redirigir')
        const url = new URL((r as { url: string }).url)
        expect(url.origin + url.pathname).toBe(params.redirectUri)
        expect(url.searchParams.get('state')).toBe('st-1')
        expect(url.searchParams.get('code')).toBeTruthy()
    })

    it('con credenciales malas vuelve a pintar el formulario con el motivo y sin código', async () => {
        const { proveedor } = montar()
        const { firma } = await pedirAutorizacion(proveedor)

        const r = await proveedor.conectar({ solicitud: firma, email: 'dueno@x.com', clave: 'mal' })

        expect(r).toMatchObject({ tipo: 'formulario' })
        expect((r as { html: string }).html).toContain('Correo o contraseña incorrectos.')
    })

    it('una solicitud alterada no se acepta', async () => {
        const { proveedor, iniciarSesion } = montar()
        const { firma } = await pedirAutorizacion(proveedor)
        const [datos, sello] = firma.split('.')
        const otra = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(datos, 'base64url').toString()), redirectUri: 'https://evil.com/cb' })).toString('base64url')

        const r = await proveedor.conectar({ solicitud: `${otra}.${sello}`, email: 'dueno@x.com', clave: 'bien' })

        expect(r).toMatchObject({ tipo: 'error' })
        expect(iniciarSesion).not.toHaveBeenCalled()
    })

    it('canje del código: tokens una vez; el reto PKCE es el de la solicitud', async () => {
        const { proveedor } = montar()
        const { firma } = await pedirAutorizacion(proveedor)
        const r = await proveedor.conectar({ solicitud: firma, email: 'dueno@x.com', clave: 'bien' }) as { url: string }
        const code = new URL(r.url).searchParams.get('code')!

        expect(await proveedor.challengeForAuthorizationCode(cliente as never, code)).toBe('reto')
        const t = await proveedor.exchangeAuthorizationCode(cliente as never, code, undefined, params.redirectUri)
        expect(t.access_token).toBeTruthy()
        await expect(proveedor.exchangeAuthorizationCode(cliente as never, code, undefined, params.redirectUri)).rejects.toThrow()

        const info = await proveedor.verifyAccessToken(t.access_token)
        expect(info).toMatchObject({ clientId: 'c1', extra: { usuarioId: 'u1' } })
    })

    it('canje con otra redirect_uri: rechazo', async () => {
        const { proveedor } = montar()
        const { firma } = await pedirAutorizacion(proveedor)
        const r = await proveedor.conectar({ solicitud: firma, email: 'dueno@x.com', clave: 'bien' }) as { url: string }
        const code = new URL(r.url).searchParams.get('code')!

        await expect(proveedor.exchangeAuthorizationCode(cliente as never, code, undefined, 'https://evil.com/cb')).rejects.toThrow()
    })

    it('refresco rota tokens; si el usuario ya no es válido, rechaza y borra su sesión', async () => {
        const m = montar()
        const t = m.almacen.emitirTokens('c1', 'u1', null)
        m.almacen.guardarValor('u1', 'sesion', 'x')

        const nuevos = await m.proveedor.exchangeRefreshToken(cliente as never, t.refresh_token)
        expect(nuevos.refresh_token).not.toBe(t.refresh_token)

        m.comprobarUsuario.mockResolvedValueOnce(false)
        await expect(m.proveedor.exchangeRefreshToken(cliente as never, nuevos.refresh_token!)).rejects.toThrow()
        expect(m.almacen.leerValor('u1', 'sesion')).toBeNull()
    })

    it('token de acceso desconocido: error de token inválido', async () => {
        const { proveedor } = montar()
        await expect(proveedor.verifyAccessToken('nada')).rejects.toThrow()
    })
})

describe('refresco con Supabase caído', () => {
    it('falla sin gastar el token de refresco ni borrar la sesión', async () => {
        const m = montar()
        const t = m.almacen.emitirTokens('c1', 'u1', null)
        m.almacen.guardarValor('u1', 'sesion', 'x')

        m.comprobarUsuario.mockRejectedValueOnce(new Error('fetch failed'))
        await expect(m.proveedor.exchangeRefreshToken(cliente as never, t.refresh_token!)).rejects.not.toBeInstanceOf(InvalidGrantError)

        expect(m.almacen.leerValor('u1', 'sesion')).toBe('x')
        const nuevos = await m.proveedor.exchangeRefreshToken(cliente as never, t.refresh_token!)
        expect(nuevos.access_token).toBeTruthy()
    })
})

describe('registro de clientes y pantalla de conexión', () => {
    it('solo acepta clientes que vuelven a Claude o a esta máquina', async () => {
        const { proveedor } = montar()
        const registrar = (uri: string) => proveedor.clientsStore.registerClient!({ client_id: 'x', redirect_uris: [uri] } as never)

        for (const ok of ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback', 'http://localhost:6274/cb', 'http://127.0.0.1:33418/callback']) {
            await expect(Promise.resolve().then(() => registrar(ok))).resolves.toBeTruthy()
        }
        for (const mal of ['https://evil.com/cb', 'http://claude.ai/api/mcp/auth_callback', 'https://claude.ai.evil.com/cb', 'https://localhost.evil.com/cb']) {
            await expect(Promise.resolve().then(() => registrar(mal))).rejects.toThrow()
        }
    })

    it('el formulario dice qué aplicación pide acceso y a dónde vuelve', async () => {
        const { proveedor } = montar()
        cliente.client_name = 'Claude <b>'
        try {
            const { html } = await pedirAutorizacion(proveedor)
            expect(html).toContain('Claude &#60;b&#62;')
            expect(html).toContain('claude.ai')
        } finally { delete cliente.client_name }
    })
})
