-- ══════════════════════════════════════════════════════════════
-- Clientes por teléfono, para la ficha de cobros en Chatwoot.
--
-- Compara números normalizados (normalizar_telefono, migración
-- 20261207_01), así "+1 809-555-0000" y "8095550000" son el mismo.
-- SECURITY INVOKER: corre con la sesión del agente y la RLS decide qué
-- clientes ve (el admin todos; el agente los suyos). Incluye inactivos
-- para que la ficha muestre también un registro viejo.
-- ══════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.buscar_clientes_por_telefono(p_telefono TEXT)
RETURNS SETOF public.clientes
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT c.*
      FROM public.clientes c
     WHERE public.normalizar_telefono(p_telefono) IS NOT NULL
       AND public.normalizar_telefono(c.telefono) = public.normalizar_telefono(p_telefono)
     LIMIT 20
$$;

REVOKE EXECUTE ON FUNCTION public.buscar_clientes_por_telefono(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.buscar_clientes_por_telefono(TEXT) TO authenticated;
