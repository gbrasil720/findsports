/*
 * WEB-578: a sigla e as duas cores de cada time, o distintivo dos "Jogos de
 * hoje" do site. Não é o escudo do clube (marca registrada): são letras e
 * cores, próximas das oficiais. A chave é a do catálogo (`catalog/data`), e
 * time fora daqui fica com o visual neutro. Cobre a Série A e boa parte das
 * séries B e C, as cinco grandes ligas da Europa, Portugal, NBA e NFL.
 *
 * Só o servidor lê, para a lista não entrar no JavaScript do site.
 */

/** Sigla, cor de cima (onde vão as letras) e cor da faixa de baixo. */
type Colors = readonly [code: string, main: string, stripe: string]

const DARK = '#12120f'
const WHITE = '#ffffff'

export const TEAM_COLORS: Record<string, Colors> = {
  // Brasil
  Q83459: ['BRA', '#ffdc02', '#009739'],
  Q35933: ['COR', DARK, WHITE],
  Q38568: ['SAO', WHITE, '#d5001c'],
  Q17479: ['FLA', '#c8102e', DARK],
  Q80964: ['PAL', '#006437', WHITE],
  Q80955: ['SAN', WHITE, DARK],
  Q80987: ['FLU', '#7a1c36', '#00613c'],
  Q80958: ['BOT', DARK, WHITE],
  Q80845: ['INT', '#d6001c', WHITE],
  Q221695: ['GRE', '#0a6fb0', DARK],
  Q270995: ['CAM', DARK, WHITE],
  Q188277: ['CRU', '#003da5', WHITE],
  Q188841: ['FOR', '#0a4ea2', '#d8202a'],
  Q506832: ['CAP', '#c8102e', DARK],
  Q5014111: ['VAS', DARK, WHITE],
  Q2536715: ['CHA', '#00793d', WHITE],
  Q274465: ['VIT', '#d5001c', DARK],
  Q198032: ['BAH', '#0a4ea2', '#d8202a'],
  Q374069: ['AVA', '#0061a8', WHITE],
  Q910453: ['JUV', '#00793d', WHITE],
  Q219098: ['SPO', '#d5001c', DARK],
  Q816779: ['GOI', '#00623a', WHITE],
  Q218334: ['FIG', DARK, WHITE],
  Q219120: ['PON', DARK, WHITE],
  Q204675: ['POR', '#d5001c', '#007a3d'],
  Q541744: ['RBB', WHITE, '#d5001c'],
  Q1052219: ['CEA', DARK, WHITE],
  Q598834: ['CRI', '#ffd400', DARK],
  Q198034: ['ACG', '#d5001c', DARK],
  Q1133475: ['GUA', '#00793d', WHITE],
  Q338285: ['AME', '#00793d', DARK],
  Q478317: ['CFC', '#00594c', WHITE],
  Q838534: ['PAR', '#00529f', '#d8202a'],
  Q73971: ['NAU', '#d5001c', WHITE],
  Q508440: ['STA', '#d5001c', DARK],
  Q2945011: ['CUI', '#00673b', '#ffd400'],
  Q928885: ['CSA', '#00529f', WHITE],
  Q1024264: ['CRB', '#d5001c', WHITE],
  Q1633430: ['LON', '#0072bc', WHITE],
  Q1508285: ['PAY', '#0072bc', WHITE],
  Q287129: ['ABC', DARK, WHITE],
  Q2911646: ['BPB', DARK, '#d5001c'],
  Q2622870: ['MIR', '#ffd400', '#00793d'],
  Q482262: ['ARN', '#d5001c', WHITE],
  Q2552872: ['REM', '#12284c', WHITE],
  Q1513287: ['VIL', '#d5001c', WHITE],
  Q2332493: ['BSP', '#d5001c', DARK],
  Q1703589: ['CAX', '#7a1c36', '#5bb4e5'],
  Q2453706: ['SAM', '#ffd400', '#00793d'],
  Q2553450: ['VRE', '#ffd400', DARK],
  Q2580083: ['OPE', DARK, WHITE],
  Q739701: ['CON', '#0a4ea2', WHITE],
  Q2663005: ['BRU', '#ffd400', '#d5001c'],
  Q674632: ['YPI', '#ffd400', '#00793d'],
  Q10292312: ['NOV', '#ffd400', DARK],
  Q557103: ['SBE', '#ffd400', DARK],
  Q9636189: ['ATC', DARK, WHITE],

  // Inglaterra
  Q18656: ['MUN', '#da020e', DARK],
  Q1130849: ['LIV', '#c8102e', WHITE],
  Q9616: ['CHE', '#034694', WHITE],
  Q9617: ['ARS', '#db0007', WHITE],
  Q50602: ['MCI', '#6caddf', WHITE],
  Q5794: ['EVE', '#003399', WHITE],
  Q18711: ['AVL', '#670e36', '#95bfe5'],
  Q18741: ['TOT', WHITE, '#132257'],
  Q18716: ['NEW', DARK, WHITE],
  Q1128631: ['LEE', WHITE, '#1d428a'],
  Q19467: ['CRY', '#1b458f', '#c4122e'],
  Q18708: ['FUL', WHITE, DARK],
  Q18739: ['SUN', '#d5001c', WHITE],
  Q19490: ['NFO', '#d5001c', WHITE],
  Q19568: ['BOU', '#d5001c', DARK],
  Q19453: ['BHA', '#0057b8', WHITE],
  Q19571: ['BRE', '#d5001c', WHITE],
  Q19477: ['HUL', '#f5a12d', DARK],
  Q9653: ['IPS', '#0044a9', WHITE],
  Q19580: ['COV', '#87cced', '#12284c'],

  // Espanha
  Q7156: ['BAR', '#a50044', '#004d98'],
  Q8682: ['RMA', WHITE, '#febe10'],
  Q8701: ['ATM', '#cb3524', '#272e61'],
  Q8687: ['ATH', '#d5001c', WHITE],
  Q10333: ['VAL', WHITE, '#f58220'],
  Q10329: ['SEV', WHITE, '#d5001c'],
  Q8780: ['ESP', '#0070b8', WHITE],
  Q12297: ['VIL', '#ffe667', '#005187'],
  Q10315: ['RSO', '#0067b1', WHITE],
  Q8723: ['BET', '#00793d', WHITE],
  Q8749: ['CEL', '#8ac3ee', '#d5001c'],
  Q8760: ['DEP', '#0067b1', WHITE],
  Q10300: ['RAY', WHITE, '#d5001c'],
  Q8823: ['LEV', '#a5003f', '#004d98'],
  Q10286: ['OSA', '#d5001c', '#0a346f'],
  Q8806: ['GET', '#005999', WHITE],
  Q8857: ['MLG', '#0072bc', WHITE],
  Q223620: ['ALA', '#0761af', WHITE],
  Q12236: ['RAC', WHITE, '#00793d'],
  Q10512: ['ELC', WHITE, '#00793d'],

  // Itália
  Q1422: ['JUV', DARK, WHITE],
  Q1543: ['MIL', '#d5001c', DARK],
  Q631: ['INT', '#0068a8', DARK],
  Q2641: ['NAP', '#0072bc', WHITE],
  Q2739: ['ROM', '#8e1f2f', '#f0bc42'],
  Q2609: ['LAZ', '#87d8f7', WHITE],
  Q2052: ['FIO', '#482e92', WHITE],
  Q1886: ['ATA', '#1e71b8', DARK],
  Q1893: ['BOL', '#1a2f48', '#a21c26'],
  Q2074: ['GEN', '#ad1919', '#002039'],
  Q2693: ['PAR', '#ffd200', '#1b4094'],
  Q2768: ['TOR', '#8a1e03', WHITE],
  Q2798: ['UDI', DARK, WHITE],
  Q1900: ['CAG', '#a50034', '#002350'],
  Q8603: ['SAS', '#00793d', DARK],
  Q13391: ['LEC', '#ffd400', '#d5001c'],
  Q1120838: ['COM', '#1b4fa0', WHITE],
  Q501245: ['VEN', DARK, '#f5822a'],
  Q845043: ['FRO', '#ffd400', '#0067b1'],
  Q289482: ['MON', '#d5001c', WHITE],

  // Alemanha
  Q15789: ['BAY', '#d3002b', WHITE],
  Q41420: ['DOR', '#fde100', DARK],
  Q104761: ['LEV', '#d5001c', DARK],
  Q38245: ['FRA', DARK, '#d5001c'],
  Q32494: ['SCH', '#004d9d', WHITE],
  Q4512: ['STU', WHITE, '#d5001c'],
  Q101959: ['BMG', WHITE, '#00793d'],
  Q51976: ['BRE', '#00793d', WHITE],
  Q51974: ['HSV', '#0a5cad', WHITE],
  Q104770: ['COL', WHITE, '#d5001c'],
  Q22707: ['HOF', '#1961b5', WHITE],
  Q106394: ['FRE', '#d5001c', DARK],
  Q702455: ['RBL', WHITE, '#d5001c'],
  Q141971: ['UNI', '#d4011d', WHITE],
  Q105254: ['MAI', '#c3141e', WHITE],
  Q97905916: ['AUG', WHITE, '#ba3733'],
  Q160532: ['PAD', '#005ca8', DARK],
  Q692691: ['ELV', DARK, WHITE],

  // França
  Q483020: ['PSG', '#004170', '#da291c'],
  Q180305: ['MON', '#d5001c', WHITE],
  Q132885: ['MAR', WHITE, '#2faee0'],
  Q704: ['LYO', WHITE, '#1b3a8c'],
  Q19516: ['LIL', '#d5001c', '#20325f'],
  Q185163: ['NIC', '#d5001c', DARK],
  Q19509: ['REN', '#d5001c', DARK],
  Q191843: ['LEN', '#d5001c', '#ffe400'],
  Q126334: ['STR', '#0067b1', WHITE],
  Q48911: ['LOR', '#f58113', DARK],
  Q182876: ['AUX', WHITE, '#005bab'],
  Q19518: ['TOU', '#5b2d82', WHITE],
  Q218372: ['BRE', '#d5001c', WHITE],
  Q845137: ['ANG', DARK, WHITE],
  Q328658: ['HAC', '#7cc2ea', '#12284c'],
  Q1051013: ['PFC', '#12284c', '#5bb4e5'],
  Q210864: ['MNS', '#d5001c', '#ffd400'],
  Q501693: ['TRO', '#0067b1', WHITE],

  // Portugal
  Q128446: ['POR', '#00428c', WHITE],
  Q131499: ['BEN', '#d5001c', WHITE],
  Q75729: ['SPO', '#00704a', WHITE],
  Q75684: ['BRA', '#d5001c', WHITE],
  Q223450: ['VIT', WHITE, DARK],

  // NBA: a sigla é a do apelido, que é como o time é chamado aqui.
  Q121783: ['LAK', '#552583', '#fdb927'],
  Q128109: ['BUL', '#ce1141', DARK],
  Q131371: ['CEL', '#007a33', WHITE],
  Q132880: ['RAP', '#ce1141', DARK],
  Q162990: ['CAV', '#860038', '#fdbb30'],
  Q131364: ['KNI', '#006bb6', '#f58426'],
  Q159729: ['SPU', DARK, '#c4ced4'],
  Q159893: ['HAW', '#c8102e', '#fdb927'],
  Q572134: ['NET', DARK, WHITE],
  Q157376: ['WAR', '#1d428a', '#ffc72c'],
  Q166105: ['KIN', '#5a2d81', '#63727a'],
  Q163480: ['HOR', '#1d1160', '#00788c'],
  Q162954: ['NUG', '#0e2240', '#fec524'],
  Q164177: ['SUN', '#1d1160', '#e56020'],
  Q132893: ['MAV', '#00538c', '#b8c4ca'],
  Q167253: ['BLA', '#d3222a', DARK],
  Q170329: ['PAC', '#002d62', '#fdbb30'],
  Q169138: ['HEA', '#98002e', '#f9a01b'],
  Q169637: ['BUC', '#00471b', '#eee1c6'],
  Q161337: ['MAG', '#0069b5', DARK],
  Q138089: ['76E', '#006bb6', '#ed174c'],
  Q169165: ['WIZ', '#002b5c', '#e31837'],
  Q169661: ['PIS', '#1d42ba', '#c8102e'],
  Q161345: ['ROC', '#ce1141', '#c4ced4'],
  Q976396: ['CLI', '#c8102e', '#1d428a'],
  Q165529: ['GRI', '#12173f', '#5d76a9'],
  Q170649: ['JAZ', '#4e008e', '#79a3dc'],
  Q170558: ['TIM', '#0c2340', '#78be20'],
  Q172339: ['PEL', '#0c2340', '#c8102e'],
  Q180950: ['THU', '#0070b3', '#ef3b24'],

  // NFL: a mesma regra da NBA.
  Q193390: ['PAT', '#002244', '#c60c30'],
  Q223522: ['CHI', '#e31837', '#ffb81c'],
  Q205033: ['BEA', '#0b162a', '#c83803'],
  Q213837: ['PAC', '#203731', '#ffb612'],
  Q190618: ['GIA', '#0b2265', '#a71930'],
  Q272059: ['FAL', '#a71930', DARK],
  Q219714: ['EAG', '#004c54', '#a5acaf'],
  Q191477: ['STE', DARK, '#ffb612'],
  Q221878: ['SEA', '#002244', '#69be28'],
  Q212654: ['COM', '#5a1414', '#ffb612'],
  Q223511: ['BEN', '#fb4f14', DARK],
  Q204862: ['COW', '#003594', '#869397'],
  Q324523: ['RAI', DARK, '#a5acaf'],
  Q337377: ['RAM', '#003594', '#ffa300'],
  Q337758: ['49E', '#aa0000', '#b3995d'],
  Q223507: ['BRO', '#fb4f14', '#002244'],
  Q271880: ['LIO', '#0070b0', '#b0b7bc'],
  Q193753: ['COL', '#002c5f', WHITE],
  Q272220: ['CHA', '#0073b8', '#ffc20e'],
  Q221150: ['VIK', '#4f2683', '#ffc62f'],
  Q172435: ['SAI', '#d3bc8d', DARK],
  Q320484: ['TIT', '#0c2340', '#4b92db'],
  Q224164: ['CAR', '#97233f', DARK],
  Q276539: ['RAV', '#241773', '#9e7c0c'],
  Q221626: ['BIL', '#00338d', '#c60c30'],
  Q223527: ['BRW', '#311d00', '#ff3c00'],
  Q223514: ['TEX', '#03202f', '#a71930'],
  Q272223: ['JAG', '#006778', '#d7a22a'],
  Q320476: ['BUC', '#d50a0a', '#34302b'],
  Q330120: ['PAN', '#0085ca', DARK],
  Q223243: ['DOL', '#007d85', '#fc4c02'],
  Q219602: ['JET', '#125740', WHITE]
}

/** Luminância relativa da WCAG 2. */
function luminance(hex: string) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: string, b: string) {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

export type TeamBadge = {
  code: string
  main: string
  stripe: string
  /** A cor das letras: branca com 4,5:1 sobre `main`, senão escura. */
  ink: string
}

/** O distintivo do time pela chave do catálogo; nulo sem cor cadastrada. */
export function teamBadge(catalogKey: string | null): TeamBadge | null {
  const colors = catalogKey ? TEAM_COLORS[catalogKey] : undefined
  if (!colors) return null
  const [code, main, stripe] = colors
  return {
    code,
    main,
    stripe,
    ink: contrast(WHITE, main) >= 4.5 ? WHITE : DARK
  }
}
