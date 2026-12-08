-- ══════════════════════════════════════════════════════════════
-- Usuario de cobros por correo, para entrar desde Chatwoot.
--
-- El SSO verifica la sesión de Chatwoot del agente y toma su correo; con
-- esta función averigua si hay un usuario de cobros con ese correo y si
-- está activo. Solo la usa el servidor (service_role): un agente no debe
-- poder sondear qué correos tienen cuenta.
-- ══════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.usuario_cobros_por_correo(p_email TEXT)
RETURNS TABLE (id UUID, activo BOOLEAN)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p.id, p.activo
      FROM public.profiles p
      JOIN auth.users u ON u.id = p.id
     WHERE lower(u.email) = lower(trim(p_email))
     LIMIT 1
$$;

REVOKE EXECUTE ON FUNCTION public.usuario_cobros_por_correo(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usuario_cobros_por_correo(TEXT) TO service_role;
