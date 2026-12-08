import { Link, useRouteContext } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import ArrowRight from 'reicon-react/icons/ArrowRight'
import ArrowUpRight from 'reicon-react/icons/ArrowUpRight'
import Menu from 'reicon-react/icons/Menu'
import Xmark from 'reicon-react/icons/Xmark'
import { OnsideBrand } from '@/components/brand/onside-brand'
import { CookiePreferencesButton } from '@/components/consent/cookie-consent'
import {
  GUIA_FOOTER_LINKS,
  LANDING_COPY,
  NAV_ITEMS,
  SOCIAL_LINKS
} from './onside-landing-content'

type OnsideChromeProps = {
  /**
   * Prefixo das âncoras da landing: vazio nela mesma, `/` nas páginas que
   * apontam de volta para ela.
   */
  home?: '' | '/'
}

type OnsideHeaderProps = OnsideChromeProps & {
  /**
   * Id da seção escura do topo. Enquanto ela está sob o cabeçalho, ele fica
   * transparente e em cor de papel; depois dela, volta ao normal.
   */
  inkHeroId?: string
}

/**
 * WEB-232: para onde vai o bar que chega pela landing. O cadastro abre com o
 * papel de bar já escolhido.
 */
const BAR_SIGNUP_HREF = '/signup?role=pub'
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

/**
 * WEB-278: com sessão, as chamadas levam ao app; sem, ao Explorar, que abre
 * sem conta (WEB-501). O guia ainda usa este cabeçalho.
 * Lê a sessão que o `beforeLoad` da raiz já põe no contexto da rota: igual no
 * SSR e na hidratação, sem requisição a mais na página pública. `/app`
 * escolhe o destino pelo papel.
 */
function usePrimaryCta() {
  const hasSession = useRouteContext({
    from: '__root__',
    select: (ctx) => Boolean(ctx.session)
  })
  // `kind` é o destino no nome do `data-cta` (`hero_app`, `hero_explore`), para
  // o `cta_clicked` separar quem foi para o app de quem foi ao Explorar.
  return hasSession
    ? { hasSession, href: '/app', label: 'Ir para o app', kind: 'app' }
    : {
        hasSession,
        href: '/dashboard',
        label: LANDING_COPY.primaryCta,
        kind: 'explore'
      }
}

export function OnsideHeader({ home = '', inkHeroId }: OnsideHeaderProps) {
  const cta = usePrimaryCta()
  const [scrolled, setScrolled] = useState(false)
  // Começa sobre a tinta no servidor e no primeiro render: a página abre no
  // topo, e um valor diferente aqui piscaria o cabeçalho na hidratação.
  const [onInk, setOnInk] = useState(Boolean(inkHeroId))
  const [menuOpen, setMenuOpen] = useState(false)
  const menuId = useId()
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const firstLinkRef = useRef<HTMLAnchorElement>(null)
  const previousOverflow = useRef<string | null>(null)

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 12)
      if (!inkHeroId) return
      const hero = document.getElementById(inkHeroId)
      setOnInk(hero ? window.scrollY <= hero.offsetHeight - 80 : false)
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [inkHeroId])

  useEffect(() => {
    if (!menuOpen) return

    previousOverflow.current = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const frame = requestAnimationFrame(() => {
      firstLinkRef.current?.focus()
    })

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        menuButtonRef.current?.focus()
      }
    }

    const media = window.matchMedia('(min-width: 1101px)')
    const onMedia = () => {
      if (media.matches) setMenuOpen(false)
    }
    media.addEventListener('change', onMedia)
    window.addEventListener('keydown', onKeyDown)

    return () => {
      cancelAnimationFrame(frame)
      document.body.style.overflow = previousOverflow.current ?? ''
      media.removeEventListener('change', onMedia)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  function closeMenu() {
    setMenuOpen(false)
  }

  return (
    <header
      className={`onside-site-header${scrolled ? ' is-scrolled' : ''}${onInk && !menuOpen ? ' is-on-ink' : ''}`}
    >
      <div className="onside-shell onside-nav-wrap">
        <a
          className="onside-brand-link"
          href={`${home}#top`}
          aria-label="Onside — início"
        >
          <OnsideBrand />
        </a>

        <nav className="onside-nav-links" aria-label="Navegação principal">
          {NAV_ITEMS.map((item) => (
            <a key={item.id} href={`${home}${item.href}`}>
              {item.label}
            </a>
          ))}
        </nav>

        <a
          className="onside-nav-cta"
          href={cta.href}
          data-cta={`nav_${cta.kind}`}
        >
          {cta.label}{' '}
          <span className="onside-inline-icon" aria-hidden="true">
            <ArrowUpRight size={16} aria-hidden="true" focusable="false" />
          </span>
        </a>

        <button
          ref={menuButtonRef}
          className="onside-menu-button"
          type="button"
          aria-label={menuOpen ? 'Fechar menu' : 'Abrir menu'}
          aria-expanded={menuOpen}
          aria-controls={menuId}
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? (
            <Xmark size={22} aria-hidden="true" focusable="false" />
          ) : (
            <Menu size={22} aria-hidden="true" focusable="false" />
          )}
        </button>
      </div>

      <div
        id={menuId}
        className={`onside-mobile-menu${menuOpen ? ' is-open' : ''}`}
        aria-hidden={!menuOpen}
        inert={!menuOpen}
        onClick={(event) => {
          const target = event.target
          if (target instanceof Element && target.closest('a[href^="#"]')) {
            closeMenu()
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            const target = event.target
            if (target instanceof Element && target.closest('a[href^="#"]')) {
              closeMenu()
            }
          }
        }}
      >
        {NAV_ITEMS.map((item, index) => (
          <a
            key={item.id}
            ref={index === 0 ? firstLinkRef : undefined}
            href={`${home}${item.href}`}
          >
            {item.label}
          </a>
        ))}
        <a
          className="onside-button onside-button-acid"
          href={cta.href}
          data-cta={`nav_${cta.kind}`}
        >
          {cta.label}
        </a>
      </div>
    </header>
  )
}

/**
 * Botão que acompanha o ponteiro, como no desenho. Só onde há mouse e sem
 * movimento reduzido. O deslocamento vai em variáveis CSS; quem suaviza é a
 * transição do próprio botão.
 */
function useMagnet<T extends HTMLElement>() {
  const ref = useRef<T>(null)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return
    if (window.matchMedia(REDUCED_MOTION).matches) return

    const move = (event: PointerEvent) => {
      const box = element.getBoundingClientRect()
      const dx = event.clientX - box.left - box.width / 2
      const dy = event.clientY - box.top - box.height / 2
      element.style.setProperty('--magnet-x', `${dx * 0.22}px`)
      element.style.setProperty('--magnet-y', `${dy * 0.35}px`)
    }
    const leave = () => {
      element.style.removeProperty('--magnet-x')
      element.style.removeProperty('--magnet-y')
    }
    element.addEventListener('pointermove', move)
    element.addEventListener('pointerleave', leave)
    return () => {
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerleave', leave)
    }
  }, [])

  return ref
}

/**
 * Chamada principal: cadastro para quem chega, app para quem tem sessão.
 * `place` e o destino viram o `data-cta` (`hero_signup`, `final_app`…).
 */
function PrimaryCta({
  place,
  className
}: {
  place: string
  className: string
}) {
  const cta = usePrimaryCta()
  const ref = useMagnet<HTMLAnchorElement>()
  return (
    <a
      ref={ref}
      className={`onside-magnet ${className}`}
      href={cta.href}
      data-cta={`${place}_${cta.kind}`}
    >
      {cta.label}
      <span className="onside-inline-icon" aria-hidden="true">
        <ArrowRight size={16} aria-hidden="true" focusable="false" />
      </span>
    </a>
  )
}

/** Rodapé da landing v2 (Claude Design), usado também nas páginas legais. */
export function OnsideFooter({ home = '' }: OnsideChromeProps) {
  const cta = usePrimaryCta()
  const bigmarkRef = useRef<HTMLDivElement>(null)

  // O letreiro sobe quando entra na tela. Só esconde se ainda estiver abaixo
  // da dobra e com o JavaScript de pé: sem ele, fica visível.
  useEffect(() => {
    const element = bigmarkRef.current
    if (!element) return
    if (window.matchMedia(REDUCED_MOTION).matches) return
    if (element.getBoundingClientRect().top < window.innerHeight * 0.95) return

    element.setAttribute('data-reveal', 'pending')
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        element.setAttribute('data-reveal', 'in')
        observer.disconnect()
      },
      { rootMargin: '0px 0px -5% 0px' }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <footer className="onside-site-footer">
      <div className="onside-shell onside-footer-grid">
        <div className="onside-footer-lead">
          <a
            className="onside-brand-link onside-footer-brand"
            href={`${home}#top`}
            aria-label="Onside — início"
          >
            <OnsideBrand />
          </a>
          <p>Feito por quem prefere a mesa ao sofá.</p>
          <PrimaryCta place="footer" className="onside-footer-cta" />
        </div>

        <nav className="onside-footer-nav" aria-label="Rodapé">
          <div className="onside-footer-column">
            <p>Produto</p>
            {NAV_ITEMS.map((item) => (
              <a key={item.id} href={`${home}${item.href}`}>
                {item.label}
              </a>
            ))}
            <Link to="/guia">Guia</Link>
            {GUIA_FOOTER_LINKS.map((item) => (
              <a key={item.to} href={item.to}>
                {item.label}
              </a>
            ))}
          </div>
          <div className="onside-footer-column">
            <p>Conta</p>
            {cta.hasSession ? (
              <a href={cta.href}>{cta.label}</a>
            ) : (
              <>
                <Link to="/login">Entrar</Link>
                <Link to="/signup">Criar conta</Link>
              </>
            )}
          </div>
          <div className="onside-footer-column">
            <p>Para bares</p>
            <a href={BAR_SIGNUP_HREF} data-cta="footer_pub_signup">
              Cadastre seu bar
            </a>
            <a href="mailto:contato@onside.sh">Fale com a gente</a>
          </div>
          <div className="onside-footer-column">
            <p>Onside</p>
            <a href="mailto:contato@onside.sh">Contato</a>
            <Link to="/termos">Termos</Link>
            <Link to="/privacidade">Privacidade</Link>
            <CookiePreferencesButton />
          </div>
          <div className="onside-footer-column">
            <p>Redes sociais</p>
            {SOCIAL_LINKS.map((social) => (
              <a
                key={social.id}
                href={social.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {social.label}
              </a>
            ))}
          </div>
        </nav>
      </div>

      <div className="onside-shell onside-footer-bar">
        <span>© 2026 Onside</span>
        <span className="onside-footer-status">
          <span aria-hidden="true" />
          {LANDING_COPY.footerStatus}
        </span>
      </div>

      <div
        ref={bigmarkRef}
        className="onside-footer-bigmark"
        aria-hidden="true"
      >
        <div className="onside-shell">Onside</div>
      </div>
    </footer>
  )
}
