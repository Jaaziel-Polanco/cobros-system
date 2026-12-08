import { describe, it, expect } from 'vitest'
import { crearAlmacen } from './almacen'

function almacenConReloj() {
    let t = 1_000_000
    const almacen = crearAlmacen(':memory:', () => t)
    return { almacen, avanzar: (ms: number) => { t += ms } }
}

const codigo = { clientId: 'c1', usuarioId: 'u1', challenge: 'ch', redirectUri: 'https://claude.ai/cb', resource: null }

describe('clientes OAuth', () => {
    it('guarda y lee un cliente registrado', () => {
        const { almacen } = almacenConReloj()
        almacen.guardarCliente({ client_id: 'c1', redirect_uris: ['https://claude.ai/cb'] })
        expect(almacen.leerCliente('c1')).toMatchObject({ client_id: 'c1' })
        expect(almacen.leerCliente('otro')).toBeUndefined()
    })
})

describe('códigos de autorización', () => {
    it('un código se canjea una sola vez', () => {
        const { almacen } = almacenConReloj()
        const c = almacen.crearCodigo(codigo)

        expect(almacen.tomarCodigo(c, 'c1')).toMatchObject({ usuarioId: 'u1', challenge: 'ch' })
        expect(almacen.tomarCodigo(c, 'c1')).toBeNull()
    })

    it('vence a los 10 minutos', () => {
        const { almacen, avanzar } = almacenConReloj()
        const c = almacen.crearCodigo(codigo)
        avanzar(10 * 60_000 + 1)
        expect(almacen.leerCodigo(c)).toBeNull()
        expect(almacen.tomarCodigo(c, 'c1')).toBeNull()
    })

    it('no lo canjea otro cliente', () => {
        const { almacen } = almacenConReloj()
        const c = almacen.crearCodigo(codigo)
        expect(almacen.tomarCodigo(c, 'c2')).toBeNull()
    })
})

describe('tokens', () => {
    it('el de acceso dura una hora', () => {
        const { almacen, avanzar } = almacenConReloj()
        const t = almacen.emitirTokens('c1', 'u1', null)

        expect(t.expires_in).toBe(3600)
        expect(almacen.leerAcceso(t.access_token)).toMatchObject({ clientId: 'c1', usuarioId: 'u1' })
        avanzar(3600_000 + 1)
        expect(almacen.leerAcceso(t.access_token)).toBeNull()
    })

    it('el de refresco rota: el viejo deja de servir', () => {
        const { almacen } = almacenConReloj()
        const t = almacen.emitirTokens('c1', 'u1', null)

        expect(almacen.tomarRefresco(t.refresh_token, 'c1')).toMatchObject({ usuarioId: 'u1' })
        expect(almacen.tomarRefresco(t.refresh_token, 'c1')).toBeNull()
    })

    it('un token de refresco no sirve como token de acceso, ni al revés', () => {
        const { almacen } = almacenConReloj()
        const t = almacen.emitirTokens('c1', 'u1', null)
        expect(almacen.leerAcceso(t.refresh_token)).toBeNull()
        expect(almacen.tomarRefresco(t.access_token, 'c1')).toBeNull()
    })

    it('revocar a un usuario borra sus tokens y su sesión guardada', () => {
        const { almacen } = almacenConReloj()
        const t = almacen.emitirTokens('c1', 'u1', null)
        almacen.guardarValor('u1', 'sesion', 'sobre')

        almacen.revocarUsuario('u1')

        expect(almacen.leerAcceso(t.access_token)).toBeNull()
        expect(almacen.tomarRefresco(t.refresh_token, 'c1')).toBeNull()
        expect(almacen.leerValor('u1', 'sesion')).toBeNull()
    })
})

describe('vistas previas de envío', () => {
    it('se usan una vez, solo por su dueño y por 15 minutos', () => {
        const { almacen, avanzar } = almacenConReloj()
        const a = almacen.guardarVista('u1', { x: 1 })
        const b = almacen.guardarVista('u1', { x: 2 })

        expect(almacen.tomarVista(a, 'u2')).toBeNull()
        expect(almacen.tomarVista(a, 'u1')).toEqual({ x: 1 })
        expect(almacen.tomarVista(a, 'u1')).toBeNull()
        avanzar(15 * 60_000 + 1)
        expect(almacen.tomarVista(b, 'u1')).toBeNull()
    })
})
