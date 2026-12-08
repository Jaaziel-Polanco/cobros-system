import { describe, it, expect, vi } from 'vitest'
import { esSesionChatwoot, verificarSesionChatwoot, type SesionChatwoot } from './sso'

const sesion: SesionChatwoot = { 'access-token': 'tok', client: 'cli', uid: 'ana@x.com', expiry: '1', 'token-type': 'Bearer' }
const cfg = { url: 'https://chat.test', cuentaId: 1 }

function respuesta(status: number, cuerpo?: unknown) {
    return vi.fn(async () => new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), { status }))
}

describe('esSesionChatwoot', () => {
    it('acepta la sesión que guarda Chatwoot en su cookie', () => {
        expect(esSesionChatwoot(sesion)).toBe(true)
    })

    it.each([
        null, 'texto', {},
        { client: 'c', uid: 'u' },
        { 'access-token': '', client: 'c', uid: 'u' },
        { 'access-token': 'a'.repeat(600), client: 'c', uid: 'u' },
        { 'access-token': 1, client: 'c', uid: 'u' },
    ])('rechaza lo que no lo es: %j', (x) => {
        expect(esSesionChatwoot(x)).toBe(false)
    })
})

describe('verificarSesionChatwoot', () => {
    it('pregunta a Chatwoot quién es, con las cabeceras de su sesión', async () => {
        const f = respuesta(200, { email: 'ana@x.com', accounts: [{ id: 1 }] })

        await verificarSesionChatwoot(sesion, cfg, f)

        const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
        expect(url).toBe('https://chat.test/api/v1/profile')
        expect(init.headers).toMatchObject({ 'access-token': 'tok', client: 'cli', uid: 'ana@x.com' })
    })

    it('devuelve el correo normalizado si el agente es de la cuenta', async () => {
        const r = await verificarSesionChatwoot(sesion, cfg, respuesta(200, { email: ' Ana@X.com ', accounts: [{ id: 1 }] }))

        expect(r).toEqual({ ok: true, email: 'ana@x.com' })
    })

    it('sesión caducada o falsa: Chatwoot responde 401', async () => {
        expect(await verificarSesionChatwoot(sesion, cfg, respuesta(401, { errors: ['x'] })))
            .toEqual({ ok: false, motivo: 'sesion_invalida' })
    })

    it('agente de otra cuenta de Chatwoot', async () => {
        expect(await verificarSesionChatwoot(sesion, cfg, respuesta(200, { email: 'ana@x.com', accounts: [{ id: 2 }] })))
            .toEqual({ ok: false, motivo: 'otra_cuenta' })
    })

    it('perfil sin correo cuenta como sesión inválida', async () => {
        expect(await verificarSesionChatwoot(sesion, cfg, respuesta(200, { accounts: [{ id: 1 }] })))
            .toEqual({ ok: false, motivo: 'sesion_invalida' })
    })

    it('Chatwoot caído o con error', async () => {
        expect(await verificarSesionChatwoot(sesion, cfg, vi.fn(async () => { throw new Error('ECONNREFUSED') })))
            .toEqual({ ok: false, motivo: 'error_chatwoot' })
        expect(await verificarSesionChatwoot(sesion, cfg, respuesta(502)))
            .toEqual({ ok: false, motivo: 'error_chatwoot' })
    })
})
