import { describe, it, expect } from 'vitest'
import { leerContextoChatwoot } from './contexto'

const evento = (data: unknown) => JSON.stringify({ event: 'appContext', data })

describe('leerContextoChatwoot', () => {
    it('toma teléfono, nombre y conversación del contexto que manda Chatwoot', () => {
        const r = leerContextoChatwoot(evento({
            contact: { phone_number: '+18095550000', name: 'Ana Pérez' },
            conversation: { id: 77 },
            currentAgent: { id: 1 },
        }))

        expect(r).toEqual({ telefono: '+18095550000', contacto: 'Ana Pérez', conversacionId: 77 })
    })

    it('contacto sin teléfono: telefono null', () => {
        expect(leerContextoChatwoot(evento({ contact: { name: 'Ana' }, conversation: { id: 1 } })))
            .toEqual({ telefono: null, contacto: 'Ana', conversacionId: 1 })
    })

    it.each([
        ['un objeto en vez de texto', { event: 'appContext', data: {} }],
        ['JSON roto', '{event:'],
        ['otro evento', JSON.stringify({ event: 'otro', data: { contact: {} } })],
        ['sin data', JSON.stringify({ event: 'appContext' })],
        ['null', null],
    ])('%s → null', (_, x) => {
        expect(leerContextoChatwoot(x)).toBeNull()
    })
})
