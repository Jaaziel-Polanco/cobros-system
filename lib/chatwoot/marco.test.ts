import { describe, it, expect } from 'vitest'
import { politicaMarco } from './marco'

describe('politicaMarco', () => {
    it('deja enmarcar a la propia app y al origen de Chatwoot', () => {
        expect(politicaMarco('https://chat.ejemplo.com/app/accounts/1'))
            .toBe("frame-ancestors 'self' https://chat.ejemplo.com")
    })

    it.each([undefined, '', 'javascript:alert(1)', 'nourl', 'ftp://x.com'])(
        'sin una URL http(s) válida (%s) solo deja a la propia app',
        (valor) => {
            expect(politicaMarco(valor)).toBe("frame-ancestors 'self'")
        },
    )
})
