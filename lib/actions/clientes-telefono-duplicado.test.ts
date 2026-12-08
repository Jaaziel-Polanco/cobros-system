/**
 * `createCliente` / `updateCliente` ante el rechazo del trigger de teléfono
 * único (migración 20261207_01).
 *
 * El motivo tiene que volver como VALOR: Next.js redacta en producción el
 * mensaje de cualquier error lanzado desde una Server Action, y el agente
 * vería "An error occurred in the Server Components render..." en vez de
 * saber de quién es el número.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

let respuesta: { data: unknown; error: unknown }

vi.mock('@/lib/supabase/server', () => ({
    createClient: async () => {
        const fin = { select: () => ({ single: async () => respuesta }) }
        return {
            from: () => ({
                insert: () => fin,
                update: () => ({ eq: () => fin }),
            }),
        }
    },
}))

const formulario = {
    nombre: 'ANA', apellido: 'PEREZ', telefono: '+1 809 555 0101',
    dni_ruc: '', email: '', direccion: '', notas: '', agente_id: '',
}

const rechazoDelTrigger = {
    code: '23505',
    message: 'TELEFONO_DUPLICADO',
    details: JSON.stringify({ cliente_id: 'c-1', nombre: 'ANA PEREZ', telefono: '809-555-0101', agente: 'LUISA' }),
}

beforeEach(() => {
    respuesta = { data: null, error: null }
})

describe('createCliente', () => {
    it('devuelve de quién es el número en vez de lanzar', async () => {
        respuesta = { data: null, error: rechazoDelTrigger }
        const { createCliente } = await import('./clientes')

        const r = await createCliente(formulario)

        expect(r.ok).toBe(false)
        if (!r.ok) {
            expect(r.motivo).toContain('ANA PEREZ')
            expect(r.motivo).toContain('LUISA')
        }
    })

    it('devuelve el cliente creado', async () => {
        respuesta = { data: { id: 'nuevo' }, error: null }
        const { createCliente } = await import('./clientes')

        expect(await createCliente(formulario)).toEqual({ ok: true, cliente: { id: 'nuevo' } })
    })

    it('cualquier otro error se sigue lanzando', async () => {
        respuesta = { data: null, error: { code: '42501', message: 'permission denied' } }
        const { createCliente } = await import('./clientes')

        await expect(createCliente(formulario)).rejects.toThrow('permission denied')
    })
})

describe('updateCliente', () => {
    it('cambiar el número a uno ocupado devuelve el motivo', async () => {
        respuesta = { data: null, error: rechazoDelTrigger }
        const { updateCliente } = await import('./clientes')

        const r = await updateCliente('c-2', formulario)

        expect(r.ok).toBe(false)
    })
})
