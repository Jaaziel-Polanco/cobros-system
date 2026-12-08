import { FichaCliente } from '@/components/chatwoot/ficha-cliente'
import { configChatwoot } from '@/lib/chatwoot/sso'

export const dynamic = 'force-dynamic'

/** Pestaña "Cobros" de la conversación en Chatwoot (Dashboard App). */
export default function FichaPage() {
    return <FichaCliente origenChatwoot={configChatwoot()?.url ?? null} />
}
