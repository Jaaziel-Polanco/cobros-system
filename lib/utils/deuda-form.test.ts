import { describe, it, expect } from 'vitest'
import { separarDeudaYConfig } from './deuda-form'
import type { DeudaFormData } from '@/lib/validations/schemas'

const base: DeudaFormData = {
    cliente_id: '00000000-0000-0000-0000-000000000001',
    descripcion: '',
    montos_activos: true,
    monto_original: 1000,
    saldo_pendiente: 800,
    cuota_mensual: 100,
    tasa_interes: 5,
    frecuencia_pago: 'mensual',
    dia_corte_2: 20,
    fecha_corte: '2026-12-15',
    es_deuda_existente: false,
    fecha_deuda_origen: '',
    agente_id: '',
    dias_antes_vencimiento: 3,
    frecuencia_mora_h: 24,
    frecuencia_recuperacion_h: 48,
}

describe('separarDeudaYConfig', () => {
    it('separa la configuración de recordatorios de la fila de la deuda', () => {
        const { configuracion, deuda } = separarDeudaYConfig(base)

        expect(configuracion).toEqual({ dias_antes_vencimiento: 3, frecuencia_mora_h: 24, frecuencia_recuperacion_h: 48 })
        expect(deuda).toMatchObject({ monto_original: 1000, saldo_pendiente: 800, cuota_mensual: 100, tasa_interes: 5 })
    })

    it('vacíos a null y segundo corte solo si es quincenal', () => {
        const { deuda } = separarDeudaYConfig(base)

        expect(deuda).toMatchObject({ descripcion: null, fecha_deuda_origen: null, agente_id: null, dia_corte_2: null })
    })

    it('sin montos activos, montos en cero y sin cuota', () => {
        const { deuda } = separarDeudaYConfig({ ...base, montos_activos: false })

        expect(deuda).toMatchObject({ monto_original: 0, saldo_pendiente: 0, cuota_mensual: null, tasa_interes: 0 })
    })
})
