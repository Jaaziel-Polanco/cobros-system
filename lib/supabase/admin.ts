import { createClient } from '@supabase/supabase-js'

/**
 * Cliente con service_role, sin sesión. Solo para lo que ningún usuario
 * puede hacer por sí mismo (p. ej. abrir la sesión de un agente que entra
 * desde Chatwoot). Nunca para leer datos que se muestran a alguien: eso va
 * con la sesión del usuario, para que aplique la RLS.
 */
export function crearClienteAdmin() {
    return createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!,
        { auth: { autoRefreshToken: false, persistSession: false } },
    )
}
