import {
  FAQ_ITEMS,
  SOCIAL_LINKS
} from '@/components/landing/onside-landing-content'
import { SITE_URL } from '@/lib/site'

/**
 * JSON-LD da home: `WebSite`, `Organization` e `FAQPage`.
 *
 * É o `WebSite` na home que faz o Google mostrar "Onside" como nome do site no
 * resultado, em vez de "onside.sh" (developers.google.com/search/docs/
 * appearance/site-names). O `url` tem de ser a home canônica, com a barra.
 * O `Organization` dá o logo e liga os perfis das redes à marca. O `FAQPage`
 * sai de `FAQ_ITEMS`, a mesma lista que a seção "Dúvidas" mostra: o Google
 * exige que pergunta e resposta do JSON-LD estejam visíveis na página.
 */
const HOME_URL = `${SITE_URL}/`
const ORGANIZATION_ID = `${HOME_URL}#organization`

const SITE_NAME = 'Onside'

/**
 * Definição da marca, idêntica no `description` do `Organization` e na
 * abertura do `llms.txt` (o teste confere). Diz que é um app brasileiro e que
 * não é a Onside.io, com quem buscadores e IAs vinham confundindo a Onside.
 */
export const ONSIDE_DEFINITION =
  'Onside é um app brasileiro, de São Paulo, que mostra quais bares vão passar cada jogo, com telão, som, preço médio e distância. Não tem relação com a Onside.io.'

export const HOME_STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      '@id': `${HOME_URL}#website`,
      name: SITE_NAME,
      alternateName: ['Onside App', 'onside.sh'],
      url: HOME_URL,
      inLanguage: 'pt-BR',
      publisher: { '@id': ORGANIZATION_ID }
    },
    {
      '@type': 'Organization',
      '@id': ORGANIZATION_ID,
      name: SITE_NAME,
      alternateName: ['Onside App', 'onside.sh'],
      url: HOME_URL,
      // Quadrado, acima dos 112 px que o Google pede para logo.
      logo: {
        '@type': 'ImageObject',
        url: `${SITE_URL}/icons/icon-512.png`,
        width: 512,
        height: 512
      },
      email: 'contato@onside.sh',
      description: ONSIDE_DEFINITION,
      disambiguatingDescription:
        'App brasileiro para achar bar que passa o jogo. Não é a Onside.io.',
      foundingLocation: {
        '@type': 'Place',
        name: 'São Paulo, SP, Brasil',
        address: {
          '@type': 'PostalAddress',
          addressLocality: 'São Paulo',
          addressRegion: 'SP',
          addressCountry: 'BR'
        }
      },
      areaServed: { '@type': 'Country', name: 'Brasil', identifier: 'BR' },
      knowsAbout: [
        'bares que transmitem jogos',
        'transmissão de jogos em bares',
        'futebol'
      ],
      sameAs: SOCIAL_LINKS.map((rede) => rede.href)
    },
    {
      '@type': 'FAQPage',
      '@id': `${HOME_URL}#duvidas`,
      inLanguage: 'pt-BR',
      mainEntity: FAQ_ITEMS.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: { '@type': 'Answer', text: item.answer }
      }))
    }
  ]
} as const

/** JSON para dentro de `<script>`: `<` escapado, nada fecha a tag antes da hora. */
export function jsonLd(dados: object): string {
  return JSON.stringify(dados).replaceAll('<', '\\u003c')
}
