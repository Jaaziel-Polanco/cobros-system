import { describe, it, expect } from 'vitest'
import { leerTelefonoDuplicado, mensajeTelefonoDuplicado } from './telefono-duplicado'

/** El error tal como lo entrega supabase-js cuando salta el trigger. */
const errorDelTrigger = (detalle: Record<string, unknown>) => ({
    code: '23505',
    message: 'TELEFONO_DUPLICADO',
    details: JSON.stringify(detalle),
    hint: 'Ya existe un cliente activo con ese teléfono.',
})

describe('leerTelefonoDuplicado', () => {
    it('reconoce el error del trigger y devuelve el cliente que ya existe', () => {
        const existente = leerTelefonoDuplicado(errorDelTrigger({
            cliente_id: 'c-1', nombre: 'ANA PEREZ', telefono: '809-555-0101', agente: 'LUISA',
        }))

        expect(existente).toEqual({
            cliente_id: 'c-1', nombre: 'ANA PEREZ', telefono: '809-555-0101', agente: 'LUISA',
        })
    })

    it('ignora cualquier otro error, incluida otra violación de unicidad', () => {
        expect(leerTelefonoDuplicado(null)).toBeNull()
        expect(leerTelefonoDuplicado({ code: '42501', message: 'permission denied' })).toBeNull()
        expect(leerTelefonoDuplicado({ code: '23505', message: 'duplicate key value violates unique constraint "x"' })).toBeNull()
    })

    it('si el DETAIL no se puede leer, igual lo reconoce como duplicado', () => {
        const existente = leerTelefonoDuplicado({ code: '23505', message: 'TELEFONO_DUPLICADO', details: 'basura' })

        expect(existente).not.toBeNull()
        expect(mensajeTelefonoDuplicado(existente!)).toMatch(/ya está registrado/)
    })
})

describe('mensajeTelefonoDuplicado', () => {
    it('dice de quién es el número y qué hacer', () => {
        const texto = mensajeTelefonoDuplicado({
            cliente_id: 'c-1', nombre: 'ANA PEREZ', telefono: '809-555-0101', agente: 'LUISA',
        })

        expect(texto).toContain('809-555-0101')
        expect(texto).toContain('ANA PEREZ')
        expect(texto).toContain('LUISA')
        expect(texto).toMatch(/reasigne/)
    })

    it('contempla el cliente sin agente', () => {
        const texto = mensajeTelefonoDuplicado({
            cliente_id: 'c-1', nombre: 'ANA PEREZ', telefono: '809-555-0101', agente: null,
        })

        expect(texto).toContain('sin agente asignado')
    })
})
