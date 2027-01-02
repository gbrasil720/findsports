import { createFileRoute, notFound, redirect } from '@tanstack/react-router'

import { BarGone } from '@/components/bar-page/bar-gone'
import {
  BarPage,
  type BarPageSearch,
  type LiveBar
} from '@/components/bar-page/bar-page'
import {
  barJsonLd,
  barPageDescription,
  barPageTitle,
  barSocial
} from '@/components/bar-page/bar-page-model'
import { StructuredData } from '@/components/structured-data'
import { getPublicBar } from '@/functions/public-bar'
import { pageHead } from '@/lib/page-head'
import { SITE_URL } from '@/lib/site'

const barSearch = (search: Record<string, unknown>): BarPageSearch => ({
  ...(typeof search.jogo === 'string' ? { jogo: search.jogo } : {}),
  // Lida pela página (`lerAcao`), que aceita também o formato antigo.
  ...(typeof search.acao === 'string' ? { acao: search.acao } : {}),
  // O código do link curto (`/j/<código>`): só a prévia do link o lê.
  ...(typeof search.ref === 'string' ? { ref: search.ref } : {})
})

/**
 * A página pública do bar (decisão do dono, 05/11/2026): aberta sem login,
 * indexável com o bar no ar. O endereço é `/bar/<nome-e-bairro>-<8 hex do
 * id>` (`bar-slug.ts`): quem resolve é o prefixo, e nome desatualizado
 * redireciona com 301 para o atual. Bar fora do ar responde 200 com
 * `noindex`; link sem bar, 404.
 */
export const Route = createFileRoute('/bar/$slug')({
  validateSearch: barSearch,
  loader: async ({ params, location }) => {
    // Sem `loaderDeps`: só a prévia do link lê o jogo, e com ele ali tocar num
    // jogo da página esperaria o servidor para trocar.
    const { jogo, ref } = barSearch(location.search)
    const page = await getPublicBar({ data: { slug: params.slug, jogo, ref } })
    if (!page) throw notFound()
    if (page.path !== `/bar/${params.slug}`) {
      throw redirect({
        href: `${page.path}${location.searchStr}`,
        statusCode: 301
      })
    }
    return page
  },
  head: ({ loaderData: page }) => {
    if (!page) return {}
    if (page.kind === 'off_air') {
      return pageHead({
        path: page.path,
        // Sem o nome: o bar saiu, e a página não o anuncia.
        title: 'Bar fora do ar — Onside',
        description: 'Este bar não está mostrando nada na Onside agora.',
        indexable: false
      })
    }
    const bar = page.bar as LiveBar
    const head = pageHead({
      path: page.path,
      title: barPageTitle(bar, page.now),
      description: barPageDescription(bar, page.now),
      indexable: !page.ownerPreview,
      social: page.share ?? barSocial(bar, page.now)
    })
    const image = page.share?.image ?? bar.photoUrl
    return {
      ...head,
      meta: [
        ...head.meta,
        ...(image
          ? [
              { property: 'og:image', content: image },
              { name: 'twitter:image', content: image }
            ]
          : [])
      ]
    }
  },
  notFoundComponent: () => <BarGone invalid />,
  component: BarRoute
})

function BarRoute() {
  const page = Route.useLoaderData()
  const search = Route.useSearch()
  if (page.kind === 'off_air') return <BarGone invalid={false} />
  const bar = page.bar as LiveBar
  return (
    <>
      {page.ownerPreview ? null : (
        <StructuredData
          data={barJsonLd(bar, `${SITE_URL}${page.path}`, page.now)}
        />
      )}
      <BarPage
        bar={bar}
        path={page.path}
        now={page.now}
        ownerPreview={page.ownerPreview}
        nearby={page.nearby}
        neighbors={page.neighbors}
        search={search}
      />
    </>
  )
}
