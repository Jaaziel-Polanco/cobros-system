import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/** ¿Hay sesión de cobros en este navegador (o en este iframe)? */
export async function GET() {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ usuario: null }, { status: 401 })
    const { data: perfil } = await supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle()
    return NextResponse.json({ usuario: { id: user.id, email: user.email ?? null, nombre: perfil?.full_name ?? null } })
}
