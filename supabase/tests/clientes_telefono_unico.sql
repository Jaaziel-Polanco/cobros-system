-- ══════════════════════════════════════════════════════════════
-- Verificación de 20261207_01_clientes_telefono_unico.sql
-- Ejecutar completo en Supabase Studio → SQL Editor (como postgres).
-- Todo ocurre dentro de una transacción que termina en ROLLBACK.
--
-- Usa números 809-555-01xx, que no son de ningún cliente real; el primer
-- bloque lo comprueba antes de empezar.
-- ══════════════════════════════════════════════════════════════
BEGIN;

DO $$
DECLARE
  v_a       UUID;
  v_b       UUID;
  v_c       UUID;
  v_ag1     UUID;
  v_ag2     UUID;
  v_ag3     UUID;
  v_d_mia   UUID;
  v_d_otro  UUID;
  v_d_sald  UUID;
  v_falla   BOOLEAN;
  v_detalle TEXT;
BEGIN
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.clientes
    WHERE public.normalizar_telefono(telefono) LIKE '80955501%'
  ), 'Los números de prueba ya existen en la base: cambiarlos';

  -- normalizar_telefono replica normalizarTelefono de cobranza-engine.ts
  ASSERT public.normalizar_telefono('809-555-0101')       = '8095550101', 'formato con guiones';
  ASSERT public.normalizar_telefono('+1 (809) 555-0101')  = '8095550101', 'prefijo de país';
  ASSERT public.normalizar_telefono('18095550101')        = '8095550101', '11 cifras con 1';
  ASSERT public.normalizar_telefono('402-2501619-1')      = '40225016191', 'cédula en el campo: se queda tal cual';
  ASSERT public.normalizar_telefono('123') IS NULL,                     'menos de 7 cifras';
  ASSERT public.normalizar_telefono(NULL)  IS NULL,                     'NULL';

  -- Caso 1: el primer alta pasa
  INSERT INTO public.clientes (nombre, apellido, telefono)
  VALUES ('PruebaTel', 'Original', '809-555-0101') RETURNING id INTO v_a;

  -- Caso 2: el mismo número con otro formato se rechaza, con el cliente
  -- existente en DETAIL
  v_falla := FALSE;
  BEGIN
    INSERT INTO public.clientes (nombre, apellido, telefono)
    VALUES ('PruebaTel', 'Duplicado', '+1 (809) 555-0101');
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_detalle = PG_EXCEPTION_DETAIL;
    ASSERT SQLERRM = 'TELEFONO_DUPLICADO', 'Caso 2: mensaje inesperado: ' || SQLERRM;
    v_falla := TRUE;
  END;
  ASSERT v_falla, 'Caso 2: debió rechazar el número repetido';
  ASSERT (v_detalle::jsonb ->> 'cliente_id')::UUID = v_a, 'Caso 2: DETAIL debe nombrar al cliente original';
  ASSERT v_detalle::jsonb ->> 'nombre' = 'PruebaTel Original', 'Caso 2: DETAIL debe traer el nombre';

  -- Caso 3: cambiar el número de otro cliente al de A también se rechaza
  INSERT INTO public.clientes (nombre, apellido, telefono)
  VALUES ('PruebaTel', 'Otro', '809-555-0102') RETURNING id INTO v_b;
  v_falla := FALSE;
  BEGIN
    UPDATE public.clientes SET telefono = '8095550101' WHERE id = v_b;
  EXCEPTION WHEN unique_violation THEN v_falla := TRUE;
  END;
  ASSERT v_falla, 'Caso 3: debió rechazar el cambio de número a uno ocupado';

  -- Caso 4: editar sin cambiar el número (aunque cambie el formato) pasa
  UPDATE public.clientes SET telefono = '(809) 555-0101', notas = 'editado' WHERE id = v_a;

  -- Caso 5: un cliente inactivo no ocupa el número; reactivarlo sí choca
  UPDATE public.clientes SET activo = FALSE WHERE id = v_a;
  INSERT INTO public.clientes (nombre, apellido, telefono)
  VALUES ('PruebaTel', 'Sucesor', '809-555-0101') RETURNING id INTO v_c;
  v_falla := FALSE;
  BEGIN
    UPDATE public.clientes SET activo = TRUE WHERE id = v_a;
  EXCEPTION WHEN unique_violation THEN v_falla := TRUE;
  END;
  ASSERT v_falla, 'Caso 5: reactivar un cliente con el número ocupado debió fallar';

  -- Caso 6: los duplicados que ya existían se pueden seguir editando.
  -- Se fabrica uno sin ALTER TABLE: entra como simulación y luego se le
  -- quitan las notas, que no disparan el trigger.
  INSERT INTO public.clientes (nombre, apellido, telefono, notas)
  VALUES ('PruebaTel', 'DuplicadoViejo', '809-555-0101', '__SIMULACION__') RETURNING id INTO v_b;
  UPDATE public.clientes SET notas = NULL WHERE id = v_b;
  UPDATE public.clientes SET nombre = 'PruebaTel2', telefono = '809 555 0101' WHERE id = v_b;

  -- Caso 7: el simulador queda fuera
  INSERT INTO public.clientes (nombre, apellido, telefono, notas)
  VALUES ('DEMO', 'Sim', '809-555-0101', '__SIMULACION__');

  -- Caso 8: al reasignar el cliente, sus cuentas activas del agente
  -- anterior pasan al nuevo; las saldadas y las de un tercero se quedan
  SELECT id INTO v_ag1 FROM public.profiles ORDER BY id LIMIT 1 OFFSET 0;
  SELECT id INTO v_ag2 FROM public.profiles ORDER BY id LIMIT 1 OFFSET 1;
  SELECT id INTO v_ag3 FROM public.profiles ORDER BY id LIMIT 1 OFFSET 2;
  ASSERT v_ag3 IS NOT NULL, 'Caso 8: hacen falta al menos 3 perfiles';

  UPDATE public.clientes SET agente_id = v_ag1 WHERE id = v_c;
  INSERT INTO public.deudas (cliente_id, monto_original, saldo_pendiente, fecha_corte, frecuencia_pago, agente_id)
  VALUES (v_c, 0, 0, CURRENT_DATE, 'quincenal', v_ag1) RETURNING id INTO v_d_mia;
  INSERT INTO public.deudas (cliente_id, monto_original, saldo_pendiente, fecha_corte, frecuencia_pago, agente_id)
  VALUES (v_c, 0, 0, CURRENT_DATE, 'quincenal', v_ag3) RETURNING id INTO v_d_otro;
  INSERT INTO public.deudas (cliente_id, monto_original, saldo_pendiente, fecha_corte, frecuencia_pago, agente_id, estado, etapa)
  VALUES (v_c, 0, 0, CURRENT_DATE, 'quincenal', v_ag1, 'saldado', 'saldado') RETURNING id INTO v_d_sald;

  UPDATE public.clientes SET agente_id = v_ag2 WHERE id = v_c;

  ASSERT (SELECT agente_id FROM public.deudas WHERE id = v_d_mia)  = v_ag2, 'Caso 8: la cuenta activa debió pasar al agente nuevo';
  ASSERT (SELECT agente_id FROM public.deudas WHERE id = v_d_otro) = v_ag3, 'Caso 8: la cuenta de un tercero no se toca';
  ASSERT (SELECT agente_id FROM public.deudas WHERE id = v_d_sald) = v_ag1, 'Caso 8: la cuenta saldada no se toca';

  -- Caso 9: quitar el agente (Sin asignar) no deja las cuentas sin dueño
  UPDATE public.clientes SET agente_id = NULL WHERE id = v_c;
  ASSERT (SELECT agente_id FROM public.deudas WHERE id = v_d_mia) = v_ag2, 'Caso 9: con agente NULL las cuentas se quedan';

  RAISE NOTICE 'clientes_telefono_unico: los 9 casos pasan';
END $$;

ROLLBACK;
