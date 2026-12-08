'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { destinoSeguro, entrarConChatwoot, type ResultadoEntrada } from '@/lib/chatwoot/puente'

const MENSAJES: Record<Exclude<ResultadoEntrada, 'ok'>, string> = {
    sin_acceso: 'Tu usuario de Chatwoot no tiene cuenta en cobros. Pide acceso a un administrador.',
    sin_chatwoot: 'Abre esta pantalla desde Chatwoot.',
    error: 'No se pudo entrar. Intenta de nuevo.',
}

export function Entrar({ origenChatwoot, destino }: { origenChatwoot: string | null; destino: string | null }) {
    const [estado, setEstado] = useState<ResultadoEntrada | 'cargando'>('cargando')
    const [intento, setIntento] = useState(0)

    useEffect(() => {
        let vigente = true
        const resultado: Promise<ResultadoEntrada> = origenChatwoot
            ? entrarConChatwoot(origenChatwoot)
            : Promise.resolve('error')
        void resultado.then(r => {
            if (!vigente) return
            if (r === 'ok') window.location.replace(destinoSeguro(destino))
            else setEstado(r)
        })
        return () => { vigente = false }
    }, [origenChatwoot, destino, intento])

    return (
        <div className="flex min-h-screen items-center justify-center p-6">
            {estado === 'cargando' || estado === 'ok' ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> Entrando a cobros…
                </div>
            ) : (
                <div className="max-w-sm space-y-4 text-center">
                    <p className="text-sm">{MENSAJES[estado]}</p>
                    {estado === 'error' && (
                        <Button onClick={() => { setEstado('cargando'); setIntento(n => n + 1) }}>Reintentar</Button>
                    )}
                </div>
            )}
        </div>
    )
}
