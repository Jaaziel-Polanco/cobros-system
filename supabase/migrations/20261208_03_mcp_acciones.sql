-- ══════════════════════════════════════════════════════════════
-- Registro de lo que hace el MCP del dueño (mcp/).
--
-- Cada escritura y cada envío de WhatsApp que el dueño hace desde Claude
-- deja una fila aquí, a su nombre. Solo los admin la ven y solo se inserta
-- a nombre propio; no se edita ni se borra.
-- ══════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.mcp_acciones (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    usuario_id  UUID NOT NULL REFERENCES public.profiles(id),
    herramienta TEXT NOT NULL,
    argumentos  JSONB NOT NULL DEFAULT '{}'::jsonb,
    resultado   TEXT NOT NULL,
    ids         TEXT[] NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_mcp_acciones_created_at ON public.mcp_acciones (created_at DESC);

ALTER TABLE public.mcp_acciones ENABLE ROW LEVEL SECURITY;

CREATE POLICY "mcp_acciones: lectura admin"
    ON public.mcp_acciones FOR SELECT
    USING (public.get_my_rol() = 'admin');

CREATE POLICY "mcp_acciones: registro propio admin"
    ON public.mcp_acciones FOR INSERT
    WITH CHECK (public.get_my_rol() = 'admin' AND usuario_id = auth.uid());
