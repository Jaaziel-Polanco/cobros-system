// Empaqueta el MCP en dist/index.js. Incluye el código de ../lib que importa
// (lógica compartida con la app); las dependencias de npm quedan fuera y se
// resuelven en tiempo de ejecución desde mcp/node_modules.
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const aqui = path.dirname(fileURLToPath(import.meta.url))
const raiz = path.resolve(aqui, '..')

await build({
    entryPoints: [path.join(aqui, 'src/index.ts')],
    outfile: path.join(aqui, 'dist/index.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    sourcemap: true,
    packages: 'external',
    alias: { '@': raiz },
    logLevel: 'info',
})
