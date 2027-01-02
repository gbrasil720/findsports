import {
  isReadOnlyImpersonation,
  READ_ONLY_IMPERSONATION_MESSAGE
} from '@findsports_oficial/auth/impersonation-mode'
import { captureException } from '@sentry/core'
import { initTRPC, TRPCError } from '@trpc/server'
import { getHTTPStatusCodeFromError } from '@trpc/server/http'

import type { Context } from './context'
import { actsAsFan } from './lib/acts-as-fan'
import { mensagemParaOCliente } from './lib/client-error'
import {
  deveRegistrar,
  montarLinhaDeLog,
  nivelDoLog
} from './lib/observability'

export const t = initTRPC.context<Context>().create({
  // A pilha vai na resposta com `isDev`, e o padrão do tRPC é ligá-lo em tudo
  // que não se diga produção.
  isDev: process.env.NODE_ENV === 'development',
  errorFormatter: ({ shape, error }) => ({
    ...shape,
    message: mensagemParaOCliente(error)
  })
})

export const router = t.router

/**
 * ESC-18: toda chamada passa por aqui e sai registrada, com duração e
 * desfecho. Fica na base de todos os procedimentos justamente para não
 * depender de alguém lembrar de instrumentar o próximo.
 *
 * O erro é registrado e RELANÇADO — observar não pode alterar o
 * comportamento de quem chamou.
 */
const comRegistro = t.procedure.use(async ({ path, type, next }) => {
  const inicio = performance.now()
  const resultado = await next()
  const durationMs = performance.now() - inicio

  const dados = {
    path,
    type,
    durationMs,
    ok: resultado.ok,
    errorCode: resultado.ok ? undefined : resultado.error.code
  }

  const nivel = nivelDoLog(dados)
  if (deveRegistrar(nivel)) {
    const linha = JSON.stringify(montarLinhaDeLog(dados))
    if (nivel === 'error') console.error(linha)
    else if (nivel === 'warn') console.warn(linha)
    else console.log(linha)
  }

  // Só o defeito (5xx) vai ao Sentry; recusa da regra fica no log. Sem SDK
  // iniciado (dev, testes) não faz nada.
  if (!resultado.ok && getHTTPStatusCodeFromError(resultado.error) >= 500) {
    const { cause, code } = resultado.error
    captureException(cause ?? resultado.error, { tags: { trpc: path, code } })
  }

  return resultado
})

/**
 * WEB-390: na pele de alguém em "Só olhar", nenhuma mutação passa. Fica na
 * base, junto do registro, para valer também para o procedimento que ainda
 * não existe.
 */
const comTravaDaPele = comRegistro.use(({ ctx, type, next }) => {
  if (
    type === 'mutation' &&
    isReadOnlyImpersonation(ctx.session, ctx.headers)
  ) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: READ_ONLY_IMPERSONATION_MESSAGE
    })
  }
  return next()
})

export const publicProcedure = comTravaDaPele

export const protectedProcedure = comTravaDaPele.use(({ ctx, next }) => {
  if (!ctx.session) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'Entre na sua conta para continuar.',
      cause: 'No session'
    })
  }
  if (!ctx.session.user.emailVerified) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Confirme seu e-mail para continuar.'
    })
  }
  return next({
    ctx: {
      ...ctx,
      session: ctx.session
    }
  })
})

/**
 * ESC-09: `protectedProcedure` exige apenas uma sessão — qualquer conta
 * cadastrada passa. Procedimentos de bastidor precisam de mais do que isso, e
 * a diferença não pode depender de alguém lembrar de escrever a checagem de
 * papel dentro do handler.
 *
 * Papel vem da sessão, que é assinada pelo servidor; o cliente não consegue
 * forjá-lo. A janela de propagação ao rebaixar um admin é a do cache de
 * sessão do ESC-02 — 60 segundos.
 */
export const adminProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (ctx.session.user.role !== 'admin') {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Acesso restrito a administradores.'
    })
  }
  // WEB-383: o Houdini pede 2FA na tela, mas a regra vale no servidor: senha
  // de admin vazada sem o segundo fator não age.
  if (ctx.session.user.twoFactorEnabled !== true) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Ações de admin pedem autenticação em dois fatores ligada.'
    })
  }
  return next({ ctx })
})

/**
 * WEB-137: o mesmo raciocínio do `adminProcedure`, para bar. Antes cada
 * procedimento de bar repetia a checagem de papel no handler, e um novo que
 * esquecesse ficava aberto a qualquer conta logada.
 *
 * Papel não é posse: quem precisa de um bar específico ainda confere o dono.
 */
export const pubProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (ctx.session.user.role !== 'pub') {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Apenas contas de bar podem acessar este recurso.'
    })
  }
  return next({ ctx })
})

/** Mesmo raciocínio do `pubProcedure`, para torcedor. */
export const fanProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!actsAsFan(ctx.session.user.role)) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Apenas torcedores podem acessar este recurso.'
    })
  }
  return next({ ctx })
})
