/**
 * Pantallas que viven dentro de Chatwoot (entrada y ficha de la
 * conversación): sin la barra lateral ni la cabecera del dashboard, que no
 * caben en el panel de Chatwoot.
 */
export default function ChatwootLayout({ children }: { children: React.ReactNode }) {
    return <div className="min-h-screen bg-background text-foreground">{children}</div>
}
