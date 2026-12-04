import { createOnsideEmailTemplate } from './email-layout'

/**
 * Aviso ao e-mail antigo quando a Onside troca o e-mail da conta pelo
 * Houdini (`adminUsers.changeEmail`). Diz para onde foi, sem link: quem não
 * pediu a troca responde a este e-mail.
 */
export function createEmailChangeNotice({
  name,
  newEmail
}: {
  name: string
  newEmail: string
}) {
  const template = createOnsideEmailTemplate({
    heading: 'Seu e-mail',
    headingAccent: 'mudou',
    tag: 'CONTA',
    intro: `Olá${name.trim() ? `, ${name.trim()}` : ''}. A pedido seu, a equipe da Onside trocou o e-mail da sua conta para ${newEmail}. Daqui em diante, entre com ele.`,
    steps: [
      'Sua senha e o que está salvo na conta continuam iguais.',
      'Os avisos da Onside passam a ir para o e-mail novo.'
    ],
    noteLabel: 'Não pediu a troca?',
    note: 'Responda a este e-mail agora e a equipe da Onside desfaz a troca.',
    reason:
      'Você recebeu este e-mail porque este endereço era o da sua conta na Onside.'
  })
  return {
    subject: 'O e-mail da sua conta na Onside mudou',
    text: template.text,
    html: template.html
  }
}
