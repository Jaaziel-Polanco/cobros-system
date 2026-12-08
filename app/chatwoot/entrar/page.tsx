import { Entrar } from '@/components/chatwoot/entrar'
import { configChatwoot } from '@/lib/chatwoot/sso'

export const dynamic = 'force-dynamic'

/**
 * Primera pantalla del iframe de Chatwoot: asegura la sesión de cobros con
 * la de Chatwoot y luego lleva a `destino` (solo rutas internas).
 */
export default async function EntrarPage({ searchParams }: { searchParams: Promise<{ destino?: string }> }) {
    const { destino } = await searchParams
    const cfg = configChatwoot()
    return <Entrar origenChatwoot={cfg?.url ?? null} destino={destino ?? null} />
}
