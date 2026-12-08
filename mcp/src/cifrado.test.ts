import { describe, it, expect } from 'vitest'
import { cifrar, descifrar } from './cifrado'

const SECRETO = 'un-secreto-de-prueba-suficientemente-largo'

describe('cifrado', () => {
    it('ida y vuelta', () => {
        expect(descifrar(cifrar('hola sesión', SECRETO), SECRETO)).toBe('hola sesión')
    })

    it('el mismo texto da sobres distintos', () => {
        expect(cifrar('x', SECRETO)).not.toBe(cifrar('x', SECRETO))
    })

    it('un sobre alterado no se descifra', () => {
        const sobre = cifrar('hola', SECRETO)
        const alterado = sobre.slice(0, -2) + (sobre.endsWith('A') ? 'BB' : 'AA')
        expect(() => descifrar(alterado, SECRETO)).toThrow()
    })

    it('con otro secreto no se descifra', () => {
        expect(() => descifrar(cifrar('hola', SECRETO), 'otro-secreto-distinto-y-largo-tambien')).toThrow()
    })
})
