import { describe, it, expect, vi, afterEach } from 'vitest'
import { destinoSeguro, pedirSesionChatwoot } from './puente'

describe('destinoSeguro', () => {
    it('deja pasar rutas internas', () => {
        expect(destinoSeguro('/clientes/abc?x=1')).toBe('/clientes/abc?x=1')
    })

    it.each(['//evil.com', 'https://evil.com', 'javascript:alert(1)', '/\\evil.com', '', null, undefined, 'clientes'])(
        'manda al dashboard cualquier otra cosa: %s',
        (d) => { expect(destinoSeguro(d)).toBe('/dashboard') },
    )
})

const CHATWOOT = 'https://chat.test'
const sesion = { 'access-token': 'tok', client: 'cli', uid: 'ana@x.com' }

/** Una ventana con un padre que recibe mensajes y a la que se le pueden "enviar" mensajes. */
function ventanaFalsa() {
    const oyentes: ((e: MessageEvent) => void)[] = []
    const enviados: { data: unknown; origen: string }[] = []
    const ventana = {
        parent: { postMessage: (data: unknown, origen: string) => { enviados.push({ data, origen }) } },
        addEventListener: (_: string, fn: (e: MessageEvent) => void) => { oyentes.push(fn) },
        removeEventListener: (_: string, fn: (e: MessageEvent) => void) => {
            const i = oyentes.indexOf(fn); if (i >= 0) oyentes.splice(i, 1)
        },
    }
    const llega = (origin: string, data: unknown) => oyentes.slice().forEach(fn => fn({ origin, data } as MessageEvent))
    return { ventana: ventana as unknown as Window, enviados, llega }
}

afterEach(() => { vi.useRealTimers() })

describe('pedirSesionChatwoot', () => {
    it('saluda solo al origen de Chatwoot', async () => {
        const v = ventanaFalsa()
        const p = pedirSesionChatwoot(CHATWOOT, v.ventana, 1000)
        v.llega(CHATWOOT, { tipo: 'cobros:puente', sesion })
        await p

        expect(v.enviados).toEqual([{ data: { tipo: 'cobros:hola' }, origen: CHATWOOT }])
    })

    it('resuelve con la sesión que manda Chatwoot', async () => {
        const v = ventanaFalsa()
        const p = pedirSesionChatwoot(CHATWOOT, v.ventana, 1000)
        v.llega(CHATWOOT, { tipo: 'cobros:puente', sesion })

        expect(await p).toEqual(sesion)
    })

    it('ignora mensajes de otro origen y de otro tipo', async () => {
        vi.useFakeTimers()
        const v = ventanaFalsa()
        const p = pedirSesionChatwoot(CHATWOOT, v.ventana, 1000)
        v.llega('https://evil.com', { tipo: 'cobros:puente', sesion })
        v.llega(CHATWOOT, { tipo: 'otra-cosa', sesion })
        v.llega(CHATWOOT, { tipo: 'cobros:puente', sesion: { uid: 'x' } })
        vi.advanceTimersByTime(1001)

        expect(await p).toBeNull()
    })

    it('fuera de Chatwoot nadie responde: null al vencer el plazo', async () => {
        vi.useFakeTimers()
        const v = ventanaFalsa()
        const p = pedirSesionChatwoot(CHATWOOT, v.ventana, 1000)
        vi.advanceTimersByTime(1001)

        expect(await p).toBeNull()
    })
})
