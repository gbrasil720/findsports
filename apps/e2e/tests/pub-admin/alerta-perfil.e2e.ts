import { signIn } from '../../fixtures/auth'
import { createEvent } from '../../fixtures/going'
import { createPub, inDays } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'

// Alerta de perfil do painel: com a semana no ar, vira o recado do Jules em
// Hoje. O link leva a Meu espaço no campo, e o X o tira por 3 dias (na conta,
// não na aba).

const TITULO = 'Que horas você abre?'

test('bar sem horário: recado em Hoje, link para Meu espaço e "Agora não"', async ({
  page
}) => {
  const pub = await createPub()
  await createEvent(pub.barId, { startsAt: inDays(2) })
  await signIn(page, pub.user)
  await page.goto('/admin')

  const alerta = page
    .getByRole('region', { name: 'Recado do Jules' })
    .filter({ hasText: TITULO })
  await expect(alerta).toBeVisible()

  await alerta.getByRole('link', { name: 'Informar horário' }).click()
  await expect(page).toHaveURL(/\/admin\/meu-espaco#esp-hor$/)
  await expect(
    page.getByRole('switch', { name: 'Aberto segunda' })
  ).toBeFocused()
  // Só Hoje mostra o alerta.
  await expect(page.getByText(TITULO)).toHaveCount(0)

  await page.goto('/admin')
  await alerta.getByRole('button', { name: /Agora não/ }).click()
  await expect(alerta).toHaveCount(0)
  await expect(
    page.getByText(/Tudo bem\. Lembramos de novo em \d+ \w+\./)
  ).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText(TITULO)).toHaveCount(0)
})
