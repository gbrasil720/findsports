/**
 * Gera `src/lib/share-card/fonts.generated.ts` com as fontes do cartão de
 * compartilhar em base64. São as do app (`apps/mobile/assets/fonts`, já
 * recortadas no latim): no Worker não há sistema de arquivos, e embutidas no
 * código elas valem igual no `vite dev`, no Worker e nos testes.
 *
 *   bun packages/api/scripts/share-card-fonts.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..', '..', '..')
const fonts = {
  anton: 'Anton-Regular.ttf',
  archivo400: 'Archivo-Regular.ttf',
  archivo600: 'Archivo-SemiBold.ttf',
  archivo700: 'Archivo-Bold.ttf',
  mono600: 'GeistMono-SemiBold.ttf'
}

const lines = Object.entries(fonts).map(([key, file]) => {
  const data = readFileSync(join(root, 'apps/mobile/assets/fonts', file))
  return `  ${key}: '${data.toString('base64')}'`
})

writeFileSync(
  join(import.meta.dir, '..', 'src/lib/share-card/fonts.generated.ts'),
  `// Gerado por packages/api/scripts/share-card-fonts.ts. Não edite.
// Anton, Archivo e Geist Mono: SIL Open Font License (apps/mobile/assets/fonts/OFL-*.txt).
export const FONT_BASE64 = {
${lines.join(',\n')}
} as const
`
)
