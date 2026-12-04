import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { MEDIA_PUBLIC_ORIGIN } from '../../env'
import { storageState } from '../../fixtures/auth'
import { insert, query } from '../../fixtures/db'
import { createEvent } from '../../fixtures/going'
import { interceptMediaUploads } from '../../fixtures/media'
import { createPub } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'
import { createUser } from '../../fixtures/users'

// Revisão do Houdini (WEB-462, WEB-478, redesign): uma fila só, o item ao
// lado (no celular, em tela cheia). Aprovar põe no ar, recusar pede o motivo;
// cada decisão vai ao Grimório. A fila é de todos os testes em paralelo: tudo
// filtra pelo bar. Os botões vão pelo teclado: no celular, os avisos e o
// botão das devtools ficam por cima do pé da tela.

test.use({ storageState: storageState('admin') })

async function barWithPending() {
  const name = `Bar Revisão ${randomUUID().slice(0, 8)}`
  const pub = await createPub({
    bar: {
      name,
      description: 'Chope gelado.',
      description_pending: 'Chope gelado e telão de 120".',
      description_review: 'pending',
      description_submitted_at: new Date()
    }
  })
  const photos = [randomUUID(), randomUUID()].map((photoId, position) => ({
    id: randomUUID(),
    url: `${MEDIA_PUBLIC_ORIGIN}/bars/${pub.barId}/gallery/${photoId}`,
    position
  }))
  for (const p of photos) {
    await insert('bar_photo', {
      ...p,
      bar_id: pub.barId,
      category: 'telao',
      caption: 'O telão do salão',
      status: 'pending',
      cover_requested: p.position === 0
    })
  }
  return { ...pub, name, photos }
}

const grimorio = (barId: string) =>
  query<{ kind: string }>(
    `SELECT kind FROM admin_action WHERE target_type = 'bar' AND target_id = $1 ORDER BY created_at`,
    [barId]
  )

/** As linhas da fila de um bar, com um pedaço do subtítulo. */
const rows = (page: Page, bar: string, sub = '') =>
  page
    .getByRole('list', { name: 'Fila' })
    .getByRole('button')
    .filter({ hasText: bar })
    .filter({ hasText: sub })

const item = (page: Page, what: string, bar: string) =>
  page.getByRole('region', { name: `${what} de ${bar}` })

/**
 * No celular o item decidido abre o próximo por cima da fila, que fica
 * inerte: volta à fila como a pessoa faria. No computador, Esc não faz nada.
 */
async function backToQueue(page: Page) {
  await page.keyboard.press('Escape')
}

async function reject(
  page: Page,
  region: ReturnType<typeof item>,
  preset?: string,
  reason?: string
) {
  await region.getByRole('button', { name: /^Recusar/ }).press('Enter')
  const form = page.getByRole('form', { name: /^Recusar/ })
  await expect(form.getByRole('button', { name: /^Recusar / })).toBeDisabled()
  if (preset) await form.getByRole('button', { name: preset }).press('Enter')
  if (reason) await form.getByLabel(/^Motivo/).fill(reason)
  await form.getByRole('button', { name: /^Recusar / }).press('Enter')
  // A recusa gravou e o formulário fechou: o Esc seguinte volta à fila.
  await expect(form).toHaveCount(0)
}

test('aprova a capa, recusa uma foto e a descrição com motivo', async ({
  page
}) => {
  await interceptMediaUploads(page)
  const bar = await barWithPending()
  await page.goto('/houdini/revisao')

  await expect(rows(page, bar.name, 'Foto')).toHaveCount(2)
  await rows(page, bar.name, 'pedida como capa').press('Enter')
  const photo = item(page, 'foto', bar.name)
  await expect(photo).toContainText('vira a capa do bar na hora')
  await expect(photo).toContainText('“O telão do salão”')
  // No celular o item cobre tudo: Tab e Shift+Tab não saem dele para a fila,
  // o cabeçalho ou as abas.
  if ((page.viewportSize()?.width ?? 1280) <= 760) {
    for (const key of ['Shift+Tab', 'Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab']) {
      await page.keyboard.press(key)
      expect(
        await photo.evaluate((el) => {
          const doc = el.ownerDocument
          const a = doc.activeElement
          const behind = '.hd-rv-list, .hd-chips, .hd-main > .hd-mtop, .hd-dock'
          if (doc.querySelectorAll(behind).length < 4) return 'sem casca'
          return el.contains(a) || !a?.closest(behind)
            ? 'ok'
            : (a?.outerHTML.slice(0, 160) ?? 'null')
        })
      ).toBe('ok')
    }
  }

  await photo.getByRole('button', { name: /^Aprovar/ }).press('Enter')
  await backToQueue(page)
  await expect(rows(page, bar.name, 'Foto')).toHaveCount(1)
  await expect
    .poll(async () => {
      const [row] = await query('SELECT photo_url FROM bar WHERE id = $1', [
        bar.barId
      ])
      return row?.photo_url
    })
    .toBe(bar.photos[0]?.url)

  await rows(page, bar.name, 'Foto').press('Enter')
  await reject(
    page,
    item(page, 'foto', bar.name),
    'Parece imagem de banco, não do bar'
  )
  await backToQueue(page)
  await expect(rows(page, bar.name, 'Foto')).toHaveCount(0)

  await rows(page, bar.name, 'Descrição').press('Enter')
  const description = item(page, 'descrição', bar.name)
  await expect(description).toContainText('Chope gelado.')
  // O que entra vem marcado contra o que está no ar.
  await expect(description.locator('ins')).toContainText('e telão de 120"')
  await reject(
    page,
    description,
    undefined,
    'Não dá para confirmar o tamanho do telão.'
  )
  await backToQueue(page)
  await expect(rows(page, bar.name)).toHaveCount(0)

  const [rejected] = await query(
    'SELECT status, rejection_reason FROM bar_photo WHERE id = $1',
    [bar.photos[1]?.id]
  )
  expect(rejected).toEqual({
    status: 'rejected',
    rejection_reason: 'Parece imagem de banco, não do bar.'
  })
  const [row] = await query(
    'SELECT description, description_review, description_rejection_reason FROM bar WHERE id = $1',
    [bar.barId]
  )
  expect(row).toEqual({
    description: 'Chope gelado.',
    description_review: 'rejected',
    description_rejection_reason: 'Não dá para confirmar o tamanho do telão.'
  })
  expect((await grimorio(bar.barId)).map((e) => e.kind)).toEqual([
    'bar.photo_approve',
    'bar.photo_reject',
    'bar.description_reject'
  ])

  // O Grimório mostra a decisão com o motivo.
  await page.goto('/houdini/grimorio')
  await expect(
    page.getByText(`recusou a descrição de ${bar.name}`)
  ).toBeVisible()
})

test('comentário da avaliação: aprova um, recusa outro com motivo (WEB-451)', async ({
  page
}) => {
  const name = `Bar Comentário ${randomUUID().slice(0, 8)}`
  const pub = await createPub({ bar: { name } })
  const { eventId } = await createEvent(pub.barId, {
    startsAt: new Date(Date.now() - 2 * 86_400_000)
  })
  const comments = [
    {
      name: 'Marina Costa',
      text: 'Som alto e telão enorme.',
      identified: true
    },
    { name: 'Pedro Okada', text: 'Liga para 11 99999-0000.', identified: false }
  ]
  const ids: string[] = []
  for (const c of comments) {
    const fan = await createUser({ name: c.name })
    const id = randomUUID()
    ids.push(id)
    await insert('bar_rating', {
      id,
      bar_id: pub.barId,
      actor_user_id: fan.id,
      event_id: eventId,
      would_return: true,
      stars: 4,
      comment: c.text,
      comment_review: 'pending',
      identified: c.identified,
      reasons: ['screen']
    })
  }
  await page.goto('/houdini/revisao')
  await page.getByRole('button', { name: /^Comentários/ }).press('Enter')
  await expect(rows(page, name)).toHaveCount(2)

  // A ordem dos dois depende do relógio: cada um é decidido pelo autor.
  for (const left of [1, 0]) {
    await rows(page, name).first().press('Enter')
    const comment = item(page, 'comentário', name)
    await expect(
      comment.getByRole('img', { name: '4 de 5 estrelas' })
    ).toBeVisible()
    await expect(comment).toContainText('Telão')
    // O admin vê quem escreveu, e se a pessoa pediu para ficar anônima.
    if ((await comment.textContent())?.includes('Marina Costa')) {
      await expect(comment).toContainText('aparece com o nome')
      await comment.getByRole('button', { name: /^Aprovar/ }).press('Enter')
    } else {
      await expect(comment).toContainText('pediu para não mostrar o nome')
      await expect(comment).toContainText('não verificada')
      await reject(page, comment, 'Tem dado pessoal')
    }
    await backToQueue(page)
    await expect(rows(page, name)).toHaveCount(left)
  }

  const saved = await query(
    'SELECT comment_review, comment_rejection_reason FROM bar_rating WHERE id = ANY($1) ORDER BY comment',
    [ids]
  )
  expect(saved).toEqual([
    {
      comment_review: 'rejected',
      comment_rejection_reason: 'Tem dado pessoal (telefone, e-mail, endereço).'
    },
    { comment_review: 'approved', comment_rejection_reason: null }
  ])
  expect((await grimorio(pub.barId)).map((e) => e.kind).sort()).toEqual([
    'bar.rating_comment_approve',
    'bar.rating_comment_reject'
  ])
})
