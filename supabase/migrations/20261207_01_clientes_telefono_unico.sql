-- ══════════════════════════════════════════════════════════════
-- Un teléfono = un cliente activo, y las cuentas siguen al cliente
-- cuando se reasigna.
--
-- EL DEFECTO
-- Un agente solo ve sus propios clientes (RLS "clientes: select") y
-- `createCliente` no comprobaba el teléfono. Cuando un cliente pasaba a
-- otro agente, ese agente no lo encontraba y lo registraba de nuevo, con
-- una cuenta nueva. La cuenta vieja seguía activa a nombre del agente
-- anterior: el cliente saldaba la nueva y el cron le seguía cobrando la
-- vieja, cada pocos días y en etapa de recuperación. También hay agentes
-- que volvieron a registrar a su propio cliente.
--
-- LO QUE HACE
-- 1. `normalizar_telefono` replica `normalizarTelefono` de
--    lib/utils/cobranza-engine.ts (solo dígitos, sin el prefijo de país 1
--    en números de 11 cifras; NULL si quedan menos de 7). Las dos tienen
--    que coincidir: es la misma clave que usa el cron para no repetir
--    mensajes al mismo número.
-- 2. Un trigger rechaza crear un cliente activo, reactivarlo o cambiarle el
--    teléfono si otro cliente activo ya tiene ese número. Va en la base y
--    no solo en la Server Action para que cubra cualquier camino de
--    escritura, y con SECURITY DEFINER para ver los clientes de todos los
--    agentes, que la RLS le oculta a quien registra.
--    Los duplicados que ya existen no se tocan: editar uno sin cambiar su
--    número sigue funcionando. Se excluyen los clientes del simulador
--    (notas = '__SIMULACION__'), que usan un número ficticio fijo.
-- 3. Al cambiar el agente de un cliente, sus cuentas activas que estaban
--    con el agente anterior pasan al nuevo. Sin esto, reasignar el cliente
--    no basta: el agente nuevo lo ve, pero no ve su cuenta (RLS de
--    `deudas` por `agente_id`), y vuelve a crear otra.
--
-- El error se lanza como unique_violation (23505), con MESSAGE
-- 'TELEFONO_DUPLICADO' y en DETAIL un JSON con el cliente existente.
-- lib/utils/telefono-duplicado.ts lo convierte en el texto que ve el
-- agente.
-- ══════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.normalizar_telefono(p_telefono TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE WHEN length(s) >= 7 THEN s END
    FROM (
        SELECT CASE WHEN length(d) = 11 AND left(d, 1) = '1' THEN substr(d, 2) ELSE d END AS s
        FROM (SELECT regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g') AS d) digitos
    ) sin_pais
$$;

CREATE INDEX IF NOT EXISTS idx_clientes_telefono_normalizado
    ON public.clientes (public.normalizar_telefono(telefono));


CREATE OR REPLACE FUNCTION public.clientes_impedir_telefono_duplicado()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_telefono TEXT;
    v_otro     RECORD;
BEGIN
    IF NEW.activo IS NOT TRUE OR NEW.notas IS NOT DISTINCT FROM '__SIMULACION__' THEN
        RETURN NEW;
    END IF;

    v_telefono := public.normalizar_telefono(NEW.telefono);
    IF v_telefono IS NULL THEN
        RETURN NEW;
    END IF;

    -- Un UPDATE que no cambia el número (ni reactiva) no se comprueba: así
    -- los duplicados anteriores a esta migración se pueden seguir editando.
    IF TG_OP = 'UPDATE'
       AND OLD.activo IS TRUE
       AND public.normalizar_telefono(OLD.telefono) IS NOT DISTINCT FROM v_telefono THEN
        RETURN NEW;
    END IF;

    -- Dos altas simultáneas del mismo número: la segunda espera a que la
    -- primera termine y entonces la ve.
    PERFORM pg_advisory_xact_lock(hashtext('clientes.telefono:' || v_telefono));

    SELECT c.id, c.nombre, c.apellido, c.telefono, p.full_name AS agente
      INTO v_otro
      FROM public.clientes c
      LEFT JOIN public.profiles p ON p.id = c.agente_id
     WHERE public.normalizar_telefono(c.telefono) = v_telefono
       AND c.activo IS TRUE
       AND c.id <> NEW.id
       AND c.notas IS DISTINCT FROM '__SIMULACION__'
     ORDER BY c.created_at
     LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'unique_violation',
            MESSAGE = 'TELEFONO_DUPLICADO',
            DETAIL  = jsonb_build_object(
                'cliente_id', v_otro.id,
                'nombre',     trim(coalesce(v_otro.nombre, '') || ' ' || coalesce(v_otro.apellido, '')),
                'telefono',   v_otro.telefono,
                'agente',     v_otro.agente
            )::TEXT,
            HINT = 'Ya existe un cliente activo con ese teléfono. Reasígnalo en vez de registrarlo de nuevo.';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clientes_telefono_unico ON public.clientes;
CREATE TRIGGER trg_clientes_telefono_unico
    BEFORE INSERT OR UPDATE OF telefono, activo ON public.clientes
    FOR EACH ROW
    EXECUTE FUNCTION public.clientes_impedir_telefono_duplicado();


CREATE OR REPLACE FUNCTION public.clientes_reasignar_cuentas_activas()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- Solo las cuentas que iban con el agente anterior: si alguna estaba
    -- asignada a propósito a un tercero, se respeta.
    UPDATE public.deudas
       SET agente_id = NEW.agente_id
     WHERE cliente_id = NEW.id
       AND estado = 'activo'
       AND agente_id IS NOT DISTINCT FROM OLD.agente_id;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_clientes_reasignar_cuentas ON public.clientes;
CREATE TRIGGER trg_clientes_reasignar_cuentas
    AFTER UPDATE OF agente_id ON public.clientes
    FOR EACH ROW
    WHEN (OLD.agente_id IS DISTINCT FROM NEW.agente_id AND NEW.agente_id IS NOT NULL)
    EXECUTE FUNCTION public.clientes_reasignar_cuentas_activas();

-- Las funciones de trigger no se llaman por RPC.
REVOKE EXECUTE ON FUNCTION public.clientes_impedir_telefono_duplicado() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clientes_reasignar_cuentas_activas() FROM PUBLIC, anon, authenticated;
