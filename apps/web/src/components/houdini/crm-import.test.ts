import { expect, test } from 'bun:test'

import { mapHeader, parseCsv, readSheet, statusFrom } from './crm-import'

test('parseCsv lê ; e , com aspas, BOM e quebra dentro de aspas', () => {
  expect(parseCsv('﻿a;b\r\n"x;1";"diz ""oi""\nlinha 2"\r\n')).toEqual([
    ['a', 'b'],
    ['x;1', 'diz "oi"\nlinha 2']
  ])
  expect(parseCsv('a,b\n1,2\n\n')).toEqual([
    ['a', 'b'],
    ['1', '2']
  ])
})

test('mapHeader casa sinônimos em português e inglês', () => {
  const { columns, ignored } = mapHeader([
    'Company',
    'Nome do contato',
    'E-mail',
    'Celular',
    'Status',
    'Observações',
    'Instagram'
  ])
  expect(columns).toEqual({
    companyName: 0,
    contactName: 1,
    email: 2,
    phone: 3,
    status: 4,
    notes: 5
  })
  expect(ignored).toEqual(['Instagram'])
})

test('statusFrom entende os rótulos do Accorise', () => {
  expect(statusFrom('Cold Call')).toBe('cold_call')
  expect(statusFrom('Em Negociação')).toBe('negotiation')
  expect(statusFrom('Follow-up')).toBe('follow_up')
  expect(statusFrom('Fechado')).toBe('closed')
  expect(statusFrom('Perdido')).toBe('lost')
  expect(statusFrom('')).toBe('lead')
  expect(statusFrom('qualquer coisa')).toBe('lead')
})

test('readSheet deixa de fora só as linhas sem empresa', () => {
  const sheet = readSheet(
    'Empresa;Contato;Telefone;Etapa\nBar do Zé;José;(11) 98765-4321;Fechado\n;Sem empresa;;\nBoteco;;;\n'
  )
  if (!sheet.ok) throw new Error(sheet.error)
  expect(sheet.incomplete).toBe(1)
  expect(sheet.leads).toEqual([
    {
      companyName: 'Bar do Zé',
      contactName: 'José',
      role: '',
      email: '',
      phone: '(11) 98765-4321',
      neighborhood: '',
      city: '',
      notes: '',
      status: 'closed'
    },
    // Só a empresa, como os do Accorise: entra sem contato.
    {
      companyName: 'Boteco',
      contactName: '',
      role: '',
      email: '',
      phone: '',
      neighborhood: '',
      city: '',
      notes: '',
      status: 'lead'
    }
  ])
  // Sem a coluna de contato também vale.
  const onlyCompany = readSheet('Empresa;Bairro\nBar da Esquina;Pinheiros\n')
  if (!onlyCompany.ok) throw new Error(onlyCompany.error)
  expect(onlyCompany.leads[0]).toMatchObject({
    companyName: 'Bar da Esquina',
    contactName: '',
    neighborhood: 'Pinheiros'
  })
})

test('readSheet recusa sem as colunas obrigatórias e acima do limite', () => {
  const missing = readSheet('Telefone;Cidade\n1;SP\n')
  expect(missing.ok).toBe(false)
  const big = readSheet(
    `Empresa;Contato\n${Array.from({ length: 2001 }, (_, i) => `B${i};C`).join('\n')}`
  )
  expect(big.ok ? '' : big.error).toContain('2.001 linhas')
  expect(readSheet('').ok).toBe(false)
})
