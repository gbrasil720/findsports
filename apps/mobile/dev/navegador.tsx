import { onlineManager } from '@tanstack/react-query'
import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import * as ScreenOrientation from 'expo-screen-orientation'
import { DevSettings, Pressable, StyleSheet, Text, View } from 'react-native'
import { useLayout } from '@/components/layout'
import { nextSplash } from '@/components/splash'
import { BackButton, INK, MUTED, Screen, Title, text } from '@/components/ui'
import { usePosture } from '@/modules/fold-posture'

/*
 * Navegador de desenvolvimento: ir direto a qualquer tela pelo código do
 * design e recarregar só a tela em que se estava (ela monta de novo e a
 * entrada toca outra vez). Abre pela aba "DEV" na borda direita
 * (`components/dev-tab.tsx`). Não existe fora de desenvolvimento: a rota
 * `app/dev.tsx` só carrega este arquivo com `__DEV__`.
 */

const EMAIL = 'gabriel@onside.sh'

type Item = {
  code: string
  label: string
  href?: Href
  /** Recarrega o app para mostrar esta splash. */
  reload?: 'completa' | 'curta'
}

const BAR_DO_ZE = 'b0b0b0b0-0000-4000-8000-000000000e01'

const ai = (params: Record<string, string>): Href => ({
  pathname: '/busca-ia',
  params: { dubla: '1', ...params }
})

const SECTIONS: { title: string; items: Item[] }[] = [
  {
    title: '02 Splash',
    items: [
      // A splash é do layout e segue o tema do sistema: só um recarregamento
      // do app a mostra de novo. A completa é a da primeira abertura do dia.
      { code: 'B1', label: 'Splash completa (recarrega)', reload: 'completa' },
      { code: 'B2', label: 'Splash curta (recarrega)', reload: 'curta' }
    ]
  },
  {
    // As quatro páginas da apresentação (4b–4e) saíram no redesign.
    title: 'Redesign · rodada 1',
    items: [{ code: 'R1 2', label: 'O jogo de hoje', href: '/hoje' }]
  },
  {
    title: '04 Conta',
    items: [
      { code: '4f', label: 'Como vai usar', href: '/profile' },
      {
        code: '4g',
        label: 'Criar conta (torcedor)',
        href: { pathname: '/sign-up', params: { role: 'fan' } }
      },
      {
        code: '4g',
        label: 'Criar conta (bar)',
        href: { pathname: '/sign-up', params: { role: 'pub' } }
      },
      {
        code: '4h',
        label: 'Confirmar e-mail',
        href: { pathname: '/verify-email', params: { email: EMAIL } }
      },
      { code: '2p', label: 'Login', href: '/sign-in' },
      {
        code: '11p',
        label: 'Esqueci a senha',
        href: { pathname: '/forgot-password', params: { email: EMAIL } }
      },
      {
        code: '11q',
        label: 'Link enviado',
        href: { pathname: '/reset-sent', params: { email: EMAIL } }
      },
      { code: '11s', label: 'Duas etapas', href: '/two-factor' }
    ]
  },
  {
    title: '05 Onboarding do torcedor',
    // Precisa de sessão de torcedor (os esportes e times vêm da API).
    items: [
      { code: '4i', label: 'Boas-vindas', href: '/onboarding' },
      { code: '4j', label: 'Esportes', href: '/onboarding/sports' },
      { code: '4k', label: 'Times', href: '/onboarding/teams' },
      { code: '4l', label: 'Distância', href: '/onboarding/distance' },
      { code: '4m', label: 'Localização', href: '/onboarding/location' },
      { code: '4n', label: 'Revisão', href: '/onboarding/review' },
      // O passeio guiado (rodada 5, 3b) no lugar do aviso só da IA (4o).
      {
        code: '3b',
        label: 'Passeio guiado',
        href: { pathname: '/explore', params: { passeio: '1' } }
      }
    ]
  },
  {
    // Claro (26d) ou escuro (26e) pelo tema do sistema. A de verdade cobre o
    // app quando o Houdini liga `app.maintenance`.
    title: '26 Erro e manutenção',
    items: [
      {
        code: '26d/26e',
        label: 'Manutenção (volta em 40 min)',
        href: { pathname: '/manutencao', params: { volta: '40' } }
      },
      { code: '26d/26e', label: 'Manutenção sem previsão', href: '/manutencao' }
    ]
  },
  {
    title: '06 Avulsas',
    items: [
      { code: '11w', label: '404', href: '/pagina-que-nao-existe' as Href },
      { code: '11x', label: 'Termos de Uso', href: '/legal' },
      {
        code: '11x',
        label: 'Privacidade',
        href: { pathname: '/legal', params: { doc: 'privacidade' } }
      }
    ]
  },
  {
    title: '07 Explorar',
    items: [
      // Claro ou escuro pelo tema do sistema; a página do bar (2g) abre
      // tocando num card ou num pino.
      { code: '2d/2e', label: 'Explorar', href: '/explore' },
      { code: '2m', label: 'Favoritos', href: '/favoritos' },
      // A folha da busca com IA de verdade (servidor; o limite e a IA fora
      // do ar dependem de `ai_run` e da chave `ai.enabled`).
      { code: '2h', label: 'Busca com IA (servidor)', href: '/busca-ia' }
    ]
  },
  {
    // Rodada 24 com o dublê (`lib/ai-dubla.ts`): sem modelo e sem crédito.
    title: '24 Busca com IA',
    items: [
      { code: '24a', label: 'Início', href: ai({}) },
      { code: '24b', label: 'Pensando', href: ai({ estado: 'pensando' }) },
      { code: '24c', label: 'Resposta', href: ai({ estado: 'resposta' }) },
      { code: '24d', label: 'Confirmar', href: ai({ estado: 'confirmar' }) },
      { code: '24e', label: 'Feito', href: ai({ estado: 'feito' }) },
      {
        code: '24·',
        label: 'Pior caso',
        href: ai({ estado: 'resposta', dubla: 'pior' })
      },
      {
        code: '24·',
        label: 'Limite do dia',
        href: ai({ estado: 'resposta', dubla: 'limite' })
      },
      {
        code: '24·',
        label: 'IA fora do ar',
        href: ai({ estado: 'resposta', dubla: 'fora' })
      },
      { code: 't24c', label: 'Peças do chat', href: '/ai-pecas' },
      { code: 't24t', label: 'Taça (estados)', href: '/mascote' }
    ]
  },
  {
    title: '08 Vou assistir',
    items: [
      // O Bar do Zé de `scripts/bar-do-ze.sql`. O código (3f) e o pós-jogo
      // (3g) abrem de Meus jogos, com jogo marcado e jogo encerrado.
      {
        code: '3d',
        label: 'Vou assistir aqui',
        href: { pathname: '/vou/[barId]', params: { barId: BAR_DO_ZE } }
      },
      { code: '3e', label: 'Meus jogos', href: '/agenda' }
    ]
  },
  {
    // A rodada de verdade vem de `scripts/bares-pra-voce.sql`; `estado`
    // força os estados de fim e vazio sem mexer no banco.
    title: '08 Sugestões',
    items: [
      { code: '23a', label: 'Bares pra você', href: '/bares-pra-voce' },
      {
        code: '23f',
        label: 'Rodada fechada',
        href: { pathname: '/bares-pra-voce', params: { estado: 'fechada' } }
      },
      {
        code: '23h',
        label: 'Rodada curta',
        href: { pathname: '/bares-pra-voce', params: { estado: 'curta' } }
      },
      {
        code: '23i',
        label: 'Nada no raio',
        href: { pathname: '/bares-pra-voce', params: { estado: 'vazio' } }
      },
      {
        code: '23j',
        label: 'Viu tudo',
        href: { pathname: '/bares-pra-voce', params: { estado: 'viu' } }
      },
      {
        code: '23k',
        label: 'Sem localização',
        href: { pathname: '/bares-pra-voce', params: { estado: 'sem-local' } }
      }
    ]
  },
  {
    title: '11 Configurações',
    items: [
      { code: '11f', label: 'Preferências', href: '/configuracoes' },
      {
        code: '11g',
        label: 'Avisos',
        href: { pathname: '/configuracoes', params: { aba: 'avisos' } }
      },
      {
        code: '11h',
        label: 'Conta',
        href: { pathname: '/configuracoes', params: { aba: 'conta' } }
      },
      {
        code: '11i',
        label: 'Privacidade',
        href: { pathname: '/configuracoes', params: { aba: 'privacidade' } }
      },
      // Sem desenho próprio: a linha de Segurança da 11h abre. Ligada, a
      // tela desliga com a senha.
      { code: '11h', label: 'Duas etapas: ligar', href: '/duas-etapas' },
      { code: 'Pele', label: 'Entrar na pele (admin)', href: '/entrar-na-pele' }
    ]
  },
  {
    title: 'S1 Amigos',
    items: [
      // Com a turma de `scripts/amigos.sql` para o torcedor logado.
      { code: '11a', label: 'Amigos', href: '/voce/amigos' },
      { code: '11b', label: 'Buscar', href: '/amigos-busca' },
      { code: '11c', label: 'Meu código', href: '/meu-codigo' },
      { code: '11d', label: 'Perfil de amigo', href: '/amigo/am-marina' },
      { code: '—', label: 'Contatos', href: '/contatos' },
      // O componente da Rodada 24 não tem código; o card mora em Avisos.
      { code: 'R24', label: 'Chamado de amigo (Avisos)', href: '/avisos' }
    ]
  },
  {
    title: '13 Ranking',
    items: [
      // Com a turma de `scripts/ranking.sql`; sem amigos, o vazio (11e).
      { code: '10d', label: 'Ranking · amigos', href: '/voce/ranking' },
      // A cidade com `scripts/ranking-cidade.sql`; desligado, o 27c.
      {
        code: '27c',
        label: 'Ranking · Global',
        href: { pathname: '/voce/ranking', params: { aba: 'global' } }
      },
      { code: '27a', label: 'Lista da cidade', href: '/voce/ranking-cidade' }
    ]
  },
  {
    title: '09 Conquistas',
    items: [
      // Com as medalhas de `scripts/conquistas.sql` para o torcedor logado.
      { code: '2i', label: 'Estante', href: '/voce/conquistas' },
      {
        code: '2j',
        label: 'Medalha',
        href: { pathname: '/conquista/[id]', params: { id: 'bar5' } }
      },
      {
        code: '2k',
        label: 'Conquista desbloqueada',
        href: { pathname: '/conquista/[id]', params: { id: 'bar5', nova: '1' } }
      }
    ]
  }
]

/** Monta a tela de novo: o parâmetro `_r` muda, a pilha cria outra. */
const fresh = (href: Href): Href => {
  const stamp = String(Date.now())
  return typeof href === 'string'
    ? { pathname: href as never, params: { _r: stamp } }
    : ({ ...href, params: { ...href.params, _r: stamp } } as Href)
}

function Row({ item, onPress }: { item: Item; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
    >
      <Text style={[styles.code, text(13, 'Bold')]}>{item.code}</Text>
      <Text style={[text(15, 'SemiBold'), { flex: 1 }]}>{item.label}</Text>
    </Pressable>
  )
}

export default function Dev() {
  const router = useRouter()
  // A classe de layout e a postura da dobra (WEB-486), para conferir ao
  // dobrar, abrir e girar.
  const layout = useLayout()
  const posture = usePosture()
  const { from, fromParams } = useLocalSearchParams<{
    from?: string
    fromParams?: string
  }>()

  const open = (href: Href) => router.replace(fresh(href))
  const current =
    from && from !== '/dev'
      ? ({
          pathname: from,
          params: fromParams ? JSON.parse(fromParams) : {}
        } as Href)
      : null

  return (
    <Screen gap={18}>
      <BackButton />
      <Title lines={[['Telas']]} size={38} />
      {current ? (
        <Row
          item={{ code: '↻', label: `Recarregar esta tela (${from})` }}
          onPress={() => open(current)}
        />
      ) : null}
      {/* Sem rede de mentira (WEB-460): o React Query pausa consultas e
          mutations e a pílula aparece; tocar de novo volta. Para a rede
          que falha de verdade, derrube o servidor do web. */}
      <Text style={[text(12, 'Bold'), { color: MUTED }]}>
        {`${layout.kind} · ${layout.nav} · ${Math.round(layout.width)}×${Math.round(layout.height)} · divide em ${layout.split}${layout.gap ? ` + ${layout.gap}` : ''} · dobra ${posture.state}${posture.angle != null ? ` ${Math.round(posture.angle)}°` : ''}${posture.orientation ? ` ${posture.orientation}` : ''}`}
      </Text>
      <Row
        item={{ code: '⌁', label: 'Simular sem rede (liga e desliga)' }}
        onPress={() => onlineManager.setOnline(!onlineManager.isOnline())}
      />
      {/* O simulador do Xcode 27 não tem menu de girar: gira o iPad daqui. */}
      <Row
        item={{ code: '⟳', label: 'Girar a tela (deitado e em pé)' }}
        onPress={() =>
          ScreenOrientation.lockAsync(
            layout.width > layout.height
              ? ScreenOrientation.OrientationLock.PORTRAIT_UP
              : ScreenOrientation.OrientationLock.LANDSCAPE_LEFT
          ).catch(() => {})
        }
      />
      {SECTIONS.map((section) => (
        <View key={section.title} style={{ gap: 8 }}>
          <Text style={[text(12, 'Bold'), { color: MUTED }]}>
            {section.title.toUpperCase()}
          </Text>
          {section.items.map((item) => (
            <Row
              key={item.code + item.label}
              item={item}
              onPress={() =>
                item.reload
                  ? nextSplash(item.reload).then(() => DevSettings.reload())
                  : item.href && open(item.href)
              }
            />
          ))}
        </View>
      ))}
    </Screen>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 6,
    backgroundColor: '#fffdf8',
    borderWidth: 1,
    borderColor: 'rgba(18,18,15,.1)'
  },
  code: {
    minWidth: 44,
    color: INK,
    fontFamily: 'GeistMono-SemiBold'
  }
})
