#!/usr/bin/env bun
/*
 * Confere a regra `rolagem-lateral` de `measure.js` em cenas de 360 px: o que
 * sai da tela tem de ser achado, o que sai de propósito não. Rode depois de
 * mexer na regra: `bun .agents/skills/ui-polish/scripts/measure-check.ts`.
 */
import { join } from 'node:path'
import { chromium } from 'playwright'

const LINE = 'font:16px/20px monospace;white-space:nowrap'
const WORDS = 'palavra '.repeat(12)
const FOUND: Record<string, string> = {
  'página que corta': `<div style="width:360px;overflow:hidden"><p style="width:420px;${LINE}">texto</p></div>`,
  'rolagem maior que a tela': `<div style="width:460px;overflow-x:auto"><p style="margin-left:330px;${LINE}">texto</p></div>`,
  'letra maior que a caixa': `<div style="width:360px;${LINE}">${WORDS}</div>`,
  'texto inteiro fora': `<p style="position:absolute;left:370px;${LINE}">texto</p>`,
  'ícone inteiro fora':
    '<button aria-label="abrir" style="position:absolute;left:380px;width:44px;height:44px"></button>',
  'campo maior que o recorte dele':
    '<input aria-label="código" style="box-sizing:border-box;width:440px;clip-path:inset(0 40px 0 0)">',
  'item fora num topo fixo': `<header style="position:fixed;inset:0 0 auto;height:60px"><a href="#a" style="position:absolute;left:372px;${LINE}">Entrar</a></header>`
}
const MEANT: Record<string, string> = {
  carrossel: `<div style="display:flex;width:360px;overflow-x:auto">${'<button style="flex:none;width:200px;height:44px">cartão</button>'.repeat(5)}</div>`,
  'carrossel dentro de carrossel': `<div style="width:360px;overflow-x:auto"><div style="width:900px;overflow-x:auto"><p style="margin-left:500px;${LINE}">texto</p></div></div>`,
  reticências: `<div style="width:200px;overflow:hidden;text-overflow:ellipsis;${LINE}"><b>${WORDS}</b>${WORDS}</div>`,
  'link de pular': `<a href="#a" style="position:absolute;left:-999px;${LINE}">Pular</a><a href="#b" style="position:absolute;top:-80px;left:330px;${LINE}">Pular para o jogo</a>`,
  'gaveta fechada': `<aside style="position:fixed;inset:0 0 auto auto;width:300px;transform:translateX(100%)"><p style="${LINE}">Menu</p><button>Sair</button></aside>`,
  letreiro: `<style>@keyframes go{to{transform:translateX(-50%)}}</style><div style="width:360px;overflow:hidden"><p style="width:1200px;animation:go 9s linear infinite;${LINE}">${WORDS}</p></div>`,
  'só para leitor de tela': `<span style="position:absolute;width:1px;height:1px;overflow:hidden;${LINE}">${WORDS}</span>`,
  'campo com recorte próprio':
    '<input aria-label="código" style="box-sizing:border-box;width:400px;clip-path:inset(0 40px 0 0)">',
  'texto que quebra': `<p style="width:360px">${WORDS}</p>`
}

const measure = await Bun.file(join(import.meta.dir, 'measure.js')).text()
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 360, height: 700 } })
let wrong = 0
for (const [scenes, want] of [
  [FOUND, true],
  [MEANT, false]
] as const)
  for (const [name, html] of Object.entries(scenes)) {
    await page.setContent(
      `<!doctype html><style>html{overflow-x:clip}body,p{margin:0}</style>${html}`
    )
    const { findings } = await page.evaluate(measure)
    const found = findings.some(
      (f: { rule: string }) => f.rule === 'rolagem-lateral'
    )
    if (found === want) continue
    wrong++
    console.log(`${want ? 'não achou' : 'alarme falso'}: ${name}`)
  }
await browser.close()
console.log(wrong ? `${wrong} erradas` : 'todas certas')
process.exit(wrong ? 1 : 0)
