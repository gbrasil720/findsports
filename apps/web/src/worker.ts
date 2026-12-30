/**
 * Entrada do Worker `onside-web` (WEB-199). Chama-se `worker.ts`, e não
 * `server.ts`, porque o TanStack Start usaria `src/server.ts` também no
 * `vite dev` em Node, onde `cloudflare:workers` não existe.
 */
/// <reference types="vite/types/importMeta.d.ts" />
import { waitUntil } from 'cloudflare:workers'
import {
  type AiBinding,
  setAiBinding
} from '@findsports_oficial/api/lib/ai/binding-slot'
import { setDeployVersion } from '@findsports_oficial/api/lib/deploy-version'
import {
  type JobMessage,
  setJobQueue
} from '@findsports_oficial/api/lib/job-queue'
import { runJob, runScheduledJobs } from '@findsports_oficial/api/lib/jobs'
import { PUSH_CRON, pushDueReminders } from '@findsports_oficial/api/lib/push'
import { limparEventoSentry } from '@findsports_oficial/api/lib/sentry-scrub'
import { SHARE_CARD_WASM } from '@findsports_oficial/api/lib/share-card/wasm.worker'
import { setShareCardWasm } from '@findsports_oficial/api/lib/share-card/wasm-slot'
import { setBackgroundTaskHandler } from '@findsports_oficial/auth/background'
import { runWithDb } from '@findsports_oficial/db'
import * as Sentry from '@sentry/cloudflare'
import handler from '@tanstack/react-start/server-entry'

import { withSecurityHeaders } from './lib/security-headers'

setBackgroundTaskHandler(waitUntil)
// O cartão de compartilhar: o Worker não compila WebAssembly de bytes, então
// os módulos do satori e do resvg chegam prontos pelo bundle.
setShareCardWasm(SHARE_CARD_WASM)

/**
 * Sentry: exceção sem tratamento, os defeitos do tRPC (`packages/api/src/index.ts`),
 * as rotinas (`lib/jobs.ts`) e todo `console.error`, agrupado pelo nome da
 * linha. `VITE_SENTRY_DSN` só existe no build do job `deploy`: em dev, no CI e
 * no E2E o SDK não envia nada. Sem tracing: a duração já está no log do Worker.
 */
function sentryOptions(env: Env): Sentry.CloudflareOptions {
  return {
    dsn: import.meta.env.VITE_SENTRY_DSN,
    enabled: Boolean(import.meta.env.VITE_SENTRY_DSN),
    release: import.meta.env.VITE_SENTRY_RELEASE,
    environment:
      env.PUBLIC_APP_URL === 'https://www.onside.sh' ? 'production' : 'preview',
    initialScope: { tags: { onde: 'worker' } },
    // Endereço, corpo e cabeçalho de pedido levam dado de pessoa.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      genAI: { inputs: false, outputs: false }
    },
    maxBreadcrumbs: 0,
    beforeSend: limparEventoSentry,
    integrations: [
      Sentry.captureConsoleIntegration({ levels: ['error'] }),
      // Avisa quando o cron diário não roda. O de 15 min fica de fora: o
      // plano grátis tem um monitor só.
      Sentry.cronTriggersIntegration({
        monitorSlug: (cron) =>
          cron === PUSH_CRON
            ? undefined
            : {
                monitorSlug: 'rotinas-diarias',
                checkinMargin: 30,
                maxRuntime: 15
              }
      })
    ]
  }
}

export default Sentry.withSentry(sentryOptions, {
  async fetch(request, env) {
    setDeployVersion(env.CF_VERSION_METADATA)
    // WEB-433: o "Rodar agora" das rotinas longas vai para a fila.
    setJobQueue(env.JOBS)
    // WEB-424: o binding do Workers AI, para a IA do app.
    setAiBinding(env.AI as unknown as AiBinding)
    // WEB-201: banco por requisição, sobre o Hyperdrive.
    const response = await runWithDb(env.HYPERDRIVE.connectionString, () =>
      handler.fetch(request)
    )
    return withSecurityHeaders(response)
  },
  // WEB-203: retenção diária de analytics pelo Cron Trigger, sem rota HTTP
  // nem segredo. A agenda está em `triggers.crons` no wrangler.jsonc. A
  // promessa é devolvida, e não posta em `waitUntil`, para que uma falha
  // marque a invocação como falha no painel.
  //
  // WEB-129: o mesmo cron reaplica o plano vigente em `bar.plan`, que é como
  // um trial vencido sai da camada do plano na busca, e o bar de teste do
  // cadastro vencido sem contratação sai do ar (WEB-357). O `finally` de
  // `runScheduledJobs` garante que uma falha ali não pule a retenção, e a
  // falha ainda marca a invocação.
  //
  // WEB-389: cada rotina deixa uma linha em `job_run`, que o Bastidores do
  // Houdini mostra.
  //
  // WEB-441: por último, os avisos da semana por e-mail aos bares, que só
  // enviam às segundas.
  //
  // WEB-433: os jogos da semana chamam a IA no cron: o binding entra aqui também.
  //
  // WEB-416: o cron de 15 min só manda os lembretes do app por push.
  async scheduled(controller, env) {
    if (controller.cron === PUSH_CRON) {
      await runWithDb(env.HYPERDRIVE.connectionString, pushDueReminders)
      return
    }
    setAiBinding(env.AI as unknown as AiBinding)
    await runWithDb(env.HYPERDRIVE.connectionString, runScheduledJobs)
  },
  // WEB-433: rotina longa pedida pelo Houdini (`lib/job-queue.ts`), com o
  // tempo de um consumidor de fila. Uma mensagem por vez e sem nova tentativa
  // (`max_retries: 0`): repetir gastaria o teto de novo, e a falha já fica em
  // `job_run`, que o Bastidores mostra.
  async queue(batch, env) {
    setAiBinding(env.AI as unknown as AiBinding)
    for (const message of batch.messages) {
      try {
        await runWithDb(env.HYPERDRIVE.connectionString, () =>
          runJob(message.body.job, 'houdini')
        )
      } catch {
        // Registrada em `job_run` por `recordJobRun`.
      }
      message.ack()
    }
  }
} satisfies ExportedHandler<Env, JobMessage>)
