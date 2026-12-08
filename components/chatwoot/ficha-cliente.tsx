'use client'

import { useEffect, useState } from 'react'
import { ExternalLink, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { leerContextoChatwoot } from '@/lib/chatwoot/contexto'
import { entrarConChatwoot, type ResultadoEntrada } from '@/lib/chatwoot/puente'
import type { FichaCliente as Ficha } from '@/lib/chatwoot/ficha'
import { ETAPA_LABELS, ESTADO_DEUDA_LABELS, type EtapaCobranza, type EstadoDeuda } from '@/lib/types'
import { formatMonto } from '@/lib/utils/template-renderer'
import { formatearFechaCalendario, formatearFechaRD } from '@/lib/utils/fecha-rd'

type Estado =
    | { paso: 'cargando' }
    | { paso: 'aviso'; texto: string }
    | { paso: 'listo'; clientes: Ficha[] }

const AVISO_ENTRADA: Record<Exclude<ResultadoEntrada, 'ok'>, string> = {
    sin_acceso: 'Tu usuario de Chatwoot no tiene cuenta en cobros. Pide acceso a un administrador.',
    sin_chatwoot: 'Abre esta pestaña desde una conversación de Chatwoot.',
    error: 'No se pudo entrar a cobros. Recarga la conversación.',
}

/** Pide a Chatwoot el contexto de la conversación y espera la respuesta. */
function pedirContexto(origen: string, ms = 5000): Promise<ReturnType<typeof leerContextoChatwoot>> {
    return new Promise(resolve => {
        const fin = (v: ReturnType<typeof leerContextoChatwoot>) => {
            clearTimeout(plazo); window.removeEventListener('message', oir); resolve(v)
        }
        const oir = (e: MessageEvent) => {
            if (e.origin !== origen) return
            const c = leerContextoChatwoot(e.data)
            if (c) fin(c)
        }
        const plazo = setTimeout(() => fin(null), ms)
        window.addEventListener('message', oir)
        window.parent.postMessage('chatwoot-dashboard-app:fetch-info', origen)
    })
}

async function cargar(origen: string | null): Promise<Estado> {
    if (!origen) return { paso: 'aviso', texto: AVISO_ENTRADA.error }
    const entrada = await entrarConChatwoot(origen)
    if (entrada !== 'ok') return { paso: 'aviso', texto: AVISO_ENTRADA[entrada] }

    const ctx = await pedirContexto(origen)
    if (!ctx) return { paso: 'aviso', texto: AVISO_ENTRADA.sin_chatwoot }
    if (!ctx.telefono) return { paso: 'aviso', texto: 'Este contacto no tiene número de teléfono.' }

    const r = await fetch(`/api/chatwoot/ficha?telefono=${encodeURIComponent(ctx.telefono)}`, { cache: 'no-store' })
    if (!r.ok) return { paso: 'aviso', texto: AVISO_ENTRADA.error }
    const { clientes, motivo } = await r.json() as { clientes: Ficha[]; motivo?: string }
    if (motivo === 'sin_telefono') return { paso: 'aviso', texto: 'Este contacto no tiene número de teléfono.' }
    if (clientes.length === 0) return { paso: 'aviso', texto: 'Este número no es cliente de cobros.' }
    return { paso: 'listo', clientes }
}

export function FichaCliente({ origenChatwoot }: { origenChatwoot: string | null }) {
    const [estado, setEstado] = useState<Estado>({ paso: 'cargando' })

    useEffect(() => {
        let vigente = true
        void cargar(origenChatwoot)
            .catch((): Estado => ({ paso: 'aviso', texto: AVISO_ENTRADA.error }))
            .then(e => { if (vigente) setEstado(e) })
        return () => { vigente = false }
    }, [origenChatwoot])

    const abrir = (ruta: string) => {
        if (origenChatwoot) window.parent.postMessage({ tipo: 'cobros:abrir-app', ruta }, origenChatwoot)
    }

    if (estado.paso === 'cargando') {
        return (
            <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Buscando en cobros…
            </div>
        )
    }
    if (estado.paso === 'aviso') return <p className="p-4 text-sm text-muted-foreground">{estado.texto}</p>

    return (
        <div className="space-y-4 p-3 text-sm">
            {estado.clientes[0]?.duplicado && (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-amber-200">
                    Hay más de un cliente con este número.
                </p>
            )}
            {estado.clientes.map(c => (
                <section key={c.id} className={`space-y-3 rounded-lg border p-3 ${c.activo ? '' : 'opacity-60'}`}>
                    <header className="flex items-start justify-between gap-2">
                        <div>
                            <h2 className="font-semibold">{c.nombre}{!c.activo && ' (inactivo)'}</h2>
                            <p className="text-xs text-muted-foreground">{c.telefono}{c.agente && ` · ${c.agente}`}</p>
                        </div>
                        <Button size="sm" variant="outline" onClick={() => abrir(`/clientes/${c.id}`)}>
                            <ExternalLink className="mr-1 h-3 w-3" /> Abrir ficha completa
                        </Button>
                    </header>

                    {c.cuentas.length === 0 ? (
                        <p className="text-xs text-muted-foreground">Sin cuentas.</p>
                    ) : c.cuentas.map(d => (
                        <div key={d.id} className="rounded-md bg-muted/40 p-2">
                            <div className="flex justify-between gap-2">
                                <span className="font-medium">{d.descripcion || 'Cuenta'}</span>
                                <span>{formatMonto(Number(d.saldo_pendiente))}</span>
                            </div>
                            <p className="text-xs text-muted-foreground">
                                {ESTADO_DEUDA_LABELS[d.estado as EstadoDeuda] ?? d.estado}
                                {d.estado === 'activo' && ` · ${ETAPA_LABELS[d.etapa as EtapaCobranza] ?? d.etapa}`}
                                {d.estado === 'activo' && d.dias_atraso > 0 && ` · ${d.dias_atraso} días de atraso`}
                                {d.estado === 'activo' && ` · corte ${formatearFechaCalendario(d.fecha_corte)}`}
                                {d.pausado && ' · pausada'}
                            </p>
                        </div>
                    ))}

                    {c.pagos.length > 0 && (
                        <div>
                            <h3 className="mb-1 text-xs font-semibold uppercase text-muted-foreground">Últimos pagos</h3>
                            <ul className="space-y-0.5 text-xs">
                                {c.pagos.map(p => (
                                    <li key={p.id} className="flex justify-between">
                                        <span>{formatearFechaRD(p.created_at)} · {p.periodo}</span>
                                        <span>{formatMonto(Number(p.monto))}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {c.envios.length > 0 && (
                        <div>
                            <h3 className="mb-1 text-xs font-semibold uppercase text-muted-foreground">Últimos recordatorios</h3>
                            <ul className="space-y-0.5 text-xs">
                                {c.envios.map(e => (
                                    <li key={e.id} className="flex justify-between">
                                        <span>{formatearFechaRD(e.sent_at)} · {ETAPA_LABELS[e.etapa as EtapaCobranza] ?? e.etapa}</span>
                                        <span className={e.estado === 'error' ? 'text-red-400' : ''}>{e.estado}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </section>
            ))}
        </div>
    )
}
