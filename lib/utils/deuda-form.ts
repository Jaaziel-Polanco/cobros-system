import type { DeudaFormData } from '@/lib/validations/schemas'

/**
 * Del formulario validado (DeudaSchema) a la fila de `deudas` y la de
 * `configuracion_recordatorio`. Pura: la usan la app (lib/actions/deudas.ts)
 * y el MCP del dueño (mcp/), para que una cuenta se guarde igual por ambos.
 */
export function separarDeudaYConfig(validated: DeudaFormData) {
    const {
        dias_antes_vencimiento,
        frecuencia_mora_h,
        frecuencia_recuperacion_h,
        cuota_mensual,
        montos_activos,
        ...deudaFields
    } = validated

    const montoOriginal = montos_activos ? (deudaFields.monto_original ?? 0) : 0
    const saldoPendiente = montos_activos ? (deudaFields.saldo_pendiente ?? 0) : 0
    const tasaInteres = montos_activos ? (deudaFields.tasa_interes ?? 0) : 0

    return {
        configuracion: {
            dias_antes_vencimiento,
            frecuencia_mora_h,
            frecuencia_recuperacion_h,
        },
        deuda: {
            cliente_id: deudaFields.cliente_id,
            descripcion: deudaFields.descripcion || null,
            monto_original: montoOriginal,
            saldo_pendiente: saldoPendiente,
            cuota_mensual: montos_activos && cuota_mensual && cuota_mensual > 0 ? cuota_mensual : null,
            tasa_interes: tasaInteres,
            frecuencia_pago: deudaFields.frecuencia_pago,
            dia_corte_2: deudaFields.frecuencia_pago === 'quincenal' ? (deudaFields.dia_corte_2 ?? null) : null,
            fecha_corte: deudaFields.fecha_corte,
            es_deuda_existente: deudaFields.es_deuda_existente,
            fecha_deuda_origen: deudaFields.fecha_deuda_origen || null,
            agente_id: deudaFields.agente_id || null,
        },
    }
}
