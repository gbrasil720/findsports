import {
  AMENITIES,
  HIDDEN_AMENITY_IDS
} from '@findsports_oficial/api/lib/amenities'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'
import { AuthField } from '@/components/auth-shell'
import { HardShadow } from '@/components/explore'
import { DotField } from '@/components/fan-card'
import { useColumn } from '@/components/layout'
import { haptic } from '@/components/motion'
import {
  HoursEditor,
  todayLine,
  type Week,
  weekSummary
} from '@/components/opening-hours'
import { PubReceipt } from '@/components/pub-receipt'
import { usePalette } from '@/components/theme'
import {
  ACID,
  errorMessage,
  Icon,
  INK,
  PAPER,
  Text,
  text,
  useStatusBar
} from '@/components/ui'
import { refreshSession } from '@/lib/auth-client'
import { dayMonth } from '@/lib/bar-owner'
import { type CepAddress, findCep, formatCep } from '@/lib/cep'
import { useSafeAreaInsets } from '@/lib/insets'
import { useOwnerBar } from '@/lib/owner'
import { queryClient, trpc } from '@/lib/trpc'

/*
 * Cadastro do bar no app (rodada 10, tela 6): a mesma ordem do cadastro do
 * web (WEB-501) com a placa do bar se preenchendo: boas-vindas,
 * estabelecimento (o CEP acha o endereço), características (com o número de
 * telas), horário (opcional: a página mostra "aberto agora"), revisão com o teste explicado e o comprovante impresso. Depois
 * vêm o primeiro jogo, completar o perfil, a rotina e o plano do teste.
 *
 * Movimento: o comprovante é um momento raro, uma vez: a fita sai linha a
 * linha (−8 → 0 e opacidade, 350 ms EASE, 95 ms entre linhas), o LED pisca
 * enquanto imprime e o háptico de sucesso sai na última linha. Movimento
 * reduzido: a fita pronta.
 */

type Step = 'welcome' | 'place' | 'features' | 'hours' | 'review' | 'receipt'
const ORDER: Step[] = ['welcome', 'place', 'features', 'hours', 'review']
/**
 * O passo de cada tela em `user.onboarding_progress` (Houdini, Pessoas). No
 * app a rotina vem depois do bar criado: ela não entra aqui.
 */
const PROGRESS_KEYS = {
  welcome: 'boas-vindas',
  place: 'estabelecimento',
  features: 'caracteristicas',
  hours: 'horario',
  review: 'revisao'
} as const
const TRIAL_DAYS = 90
const WATCH = AMENITIES.filter((a) => a.group === 'watch')
const OTHERS = AMENITIES.filter(
  (a) => a.group !== 'watch' && !HIDDEN_AMENITY_IDS.includes(a.id)
)
const SHORT: Record<number, string> = {
  1: 'Telão',
  2: 'Som ligado',
  3: 'Premiere'
}

export default function CadastroBar() {
  const router = useRouter()
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const column = useColumn()
  // Só em desenvolvimento: `?recibo=1` abre direto no comprovante, com um bar
  // de exemplo, para conferir a impressão sem cadastrar outro bar.
  const { recibo } = useLocalSearchParams<{ recibo?: string }>()
  const preview = __DEV__ && recibo === '1'
  const [step, setStep] = useState<Step>(preview ? 'receipt' : 'welcome')
  useStatusBar(palette.dark || step === 'welcome' ? 'light' : 'dark')
  const [name, setName] = useState(preview ? 'Bar do Zé' : '')
  const [cep, setCep] = useState('')
  const [found, setFound] = useState<CepAddress | null>(null)
  const [cepState, setCepState] = useState<'idle' | 'busy' | 'none' | 'fora'>(
    'idle'
  )
  // O último CEP pedido: resposta de um CEP antigo chega depois e não vale.
  const lastCep = useRef('')
  const [street, setStreet] = useState(preview ? 'Rua Aspicuelta' : '')
  const [number, setNumber] = useState(preview ? '1' : '')
  const [hood, setHood] = useState(preview ? 'Vila Madalena' : '')
  const [city, setCity] = useState(preview ? 'São Paulo' : '')
  const [uf, setUf] = useState(preview ? 'SP' : '')
  const [phone, setPhone] = useState('')
  const [amenities, setAmenities] = useState<number[]>([])
  const [screens, setScreens] = useState(1)
  // Nasce no atalho "Fim de semana diferente", como no desenho; só vai para o
  // servidor se o dono tocar em "Continuar" no passo (pular não manda nada).
  // Nada pré-escolhido: horário inventado viraria dado do bar. Sem nenhum dia
  // aberto, "Continuar" vale como pular.
  const [hours, setHours] = useState<Week>(() =>
    Array.from({ length: 7 }, () => null)
  )
  const [hoursSet, setHoursSet] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<{ at: number } | null>(
    preview ? { at: Date.now() } : null
  )
  const complete = useMutation(trpc.onboarding.completePub.mutationOptions())
  // Um teste por e-mail: sem ele a tela não o promete (quem decide é o
  // `completePub`; sem resposta vale a promessa de sempre).
  const trial =
    useQuery(trpc.onboarding.trialAvailable.queryOptions()).data?.trial !==
    false
  const owner = useOwnerBar()

  const address = [street, number].filter(Boolean).join(', ')
  const placeOk =
    name.trim().length >= 2 &&
    address.length >= 5 &&
    hood.trim().length >= 2 &&
    city.trim().length >= 2
  const index = ORDER.indexOf(step)

  // Onde parou, para o Houdini: o passo e os pulados, sem o que foi digitado.
  // Falha não atrapalha o cadastro.
  const progress = useMutation(
    trpc.onboarding.saveProgress.mutationOptions({ meta: { quiet: true } })
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: grava ao trocar de passo
  useEffect(() => {
    if (step === 'receipt' || preview) return
    progress.mutate({
      flow: 'pub',
      sentAt: Date.now(),
      step: PROGRESS_KEYS[step],
      skipped: [
        ...(index > 2 && amenities.length === 0
          ? (['caracteristicas'] as const)
          : []),
        ...(index > 3 && !hoursSet ? (['horario'] as const) : [])
      ]
    })
  }, [step])

  const onCep = async (value: string) => {
    const next = formatCep(value)
    setCep(next)
    if (next.length < 9) {
      lastCep.current = ''
      return setCepState('idle')
    }
    setCepState('busy')
    lastCep.current = next
    const address = await findCep(next)
    if (lastCep.current !== next) return
    if (address === 'fora') return setCepState('fora')
    if (!address) return setCepState('none')
    haptic.success()
    setCepState('idle')
    setFound(address)
    // CEP de cidade inteira vem sem rua e bairro: não apaga o que foi digitado.
    if (address.street) setStreet(address.street)
    if (address.neighborhood) setHood(address.neighborhood)
    if (address.city) setCity(address.city)
    setUf(address.uf)
  }

  const submit = async () => {
    setProblem(null)
    try {
      const result = await complete.mutateAsync({
        name: name.trim(),
        address,
        neighborhood: hood.trim(),
        city: city.trim(),
        ...(uf ? { uf: uf as never } : {}),
        ...(cep.length === 9 ? { cep } : {}),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        amenities,
        ...(amenities.includes(1) ? { screenCount: screens } : {}),
        ...(hoursSet ? { openingHours: hours } : {})
      })
      await refreshSession()
      queryClient.invalidateQueries()
      // Sem teste o bar fica fora do ar até contratar: sem comprovante.
      if (!result.trial) return router.replace('/plano')
      setDone({ at: Date.now() })
      setStep('receipt')
    } catch (error) {
      haptic.error()
      setProblem(
        errorMessage(error, 'Não deu para colocar o bar no ar. Tente de novo.')
      )
    }
  }

  const toggle = (id: number) =>
    setAmenities((now) =>
      now.includes(id) ? now.filter((a) => a !== id) : [...now, id]
    )

  // Bar já cadastrado (link antigo, app reaberto aqui): Hoje na casa.
  if (owner.bar && !done && !preview) return <Redirect href="/casa" />

  if (step === 'receipt' && done)
    return (
      <PubReceipt
        bar={{
          name: name.trim(),
          address,
          neighborhood: hood.trim(),
          city: city.trim(),
          uf: uf || undefined
        }}
        until={new Date(done.at + TRIAL_DAYS * 86_400_000)}
        issuedAt={new Date(done.at)}
        continueLabel="Publicar o primeiro jogo"
        onContinue={() =>
          router.replace({ pathname: '/novo-jogo', params: { primeiro: '1' } })
        }
      />
    )

  const dark = step === 'welcome'
  const fg = dark ? PAPER : palette.ink
  const bg = dark ? INK : palette.bg
  const tags = [
    ...(amenities.includes(1) ? [`TELÃO ×${screens}`] : []),
    ...amenities
      .filter((id) => id !== 1)
      .map((id) =>
        (
          SHORT[id] ??
          AMENITIES.find((a) => a.id === id)?.label ??
          ''
        ).toUpperCase()
      )
  ]

  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{
          paddingTop: insets.top + 8,
          paddingBottom: insets.bottom + 140,
          ...column(20),
          gap: 16
        }}
      >
        <View style={styles.top}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Voltar"
            hitSlop={10}
            onPress={() =>
              index > 0 ? setStep(ORDER[index - 1] as Step) : router.back()
            }
          >
            <Icon name="back" size={22} color={fg} />
          </Pressable>
          <Text
            style={[styles.mono, { color: dark ? '#aaa9a4' : palette.muted }]}
          >{`${index + 1} DE ${ORDER.length}${step === 'hours' ? ' · OPCIONAL' : ''}`}</Text>
        </View>
        <View
          style={[
            styles.progress,
            { backgroundColor: dark ? 'rgba(241,238,230,.15)' : palette.mark }
          ]}
        >
          <View
            style={[
              styles.progressFill,
              {
                width: `${((index + 1) / ORDER.length) * 100}%`,
                backgroundColor: fg
              }
            ]}
          />
        </View>

        {step === 'welcome' ? (
          <View accessible accessibilityRole="header">
            <Text style={[styles.hero, { color: PAPER }]}>VAMOS LOTAR</Text>
            <Text style={[styles.hero, { color: PAPER }]}>SUA CASA NOS</Text>
            <Text style={[styles.hero, { color: ACID }]}>DIAS DE JOGO</Text>
          </View>
        ) : null}

        <Plate
          name={name.trim() || 'Seu bar'}
          address={address ? `${address}${hood ? ` · ${hood}` : ''}` : null}
          tags={tags}
          hours={hours.some(Boolean) ? todayLine(hours) : null}
          lit={
            step === 'place'
              ? 'address'
              : step === 'features'
                ? 'tags'
                : step === 'hours'
                  ? 'hours'
                  : null
          }
        />

        {step === 'welcome' ? (
          <>
            <Pitch
              icon="tv"
              title="Divulgue sua programação"
              sub="o torcedor procura o jogo e acha o seu bar"
            />
            <Pitch
              icon="pin"
              title="Apareça pra quem está perto"
              sub="quem está no seu raio vê você primeiro"
            />
            <Text
              style={[
                text(14, 'Regular', 1.4),
                { color: '#aaa9a4', textAlign: 'center' }
              ]}
            >
              {trial
                ? '2 minutos · teste grátis de 90 dias, sem cartão'
                : '2 minutos'}
            </Text>
          </>
        ) : step === 'place' ? (
          <>
            <Title a="SEU " b="ESTABELECIMENTO" />
            <AuthField
              label="Nome do bar"
              value={name}
              onChangeText={setName}
              placeholder="Bar do Zé"
              autoCapitalize="words"
              maxLength={100}
            />
            {found ? (
              <View
                style={[
                  styles.found,
                  { borderColor: ACID, backgroundColor: palette.card }
                ]}
              >
                <View style={styles.foundCheck}>
                  <Icon name="check" size={16} color={INK} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={[text(16, 'Bold', 1.25), { color: palette.ink }]}
                  >{`CEP ${cep} encontrado`}</Text>
                  <Text
                    style={[text(14, 'Regular', 1.3), { color: palette.muted }]}
                  >
                    {[found.street, found.neighborhood, found.city]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={14}
                  onPress={() => {
                    setFound(null)
                    setCep('')
                  }}
                >
                  <Text
                    style={[
                      text(14, 'Bold', 1.3),
                      { color: palette.ink, textDecorationLine: 'underline' }
                    ]}
                  >
                    Trocar
                  </Text>
                </Pressable>
              </View>
            ) : (
              <>
                <AuthField
                  label="CEP"
                  value={cep}
                  onChangeText={onCep}
                  placeholder="05433-000"
                  keyboardType="number-pad"
                />
                {cepState !== 'idle' ? (
                  <Text
                    style={[
                      text(13.5, 'Regular', 1.3),
                      { color: palette.muted, marginTop: -6 }
                    ]}
                  >
                    {cepState === 'busy'
                      ? 'Buscando o CEP…'
                      : cepState === 'fora'
                        ? 'Não deu para buscar o CEP agora. Preencha o endereço abaixo.'
                        : 'Não achamos esse CEP. Preencha o endereço abaixo.'}
                  </Text>
                ) : null}
                <AuthField
                  label="Rua"
                  value={street}
                  onChangeText={setStreet}
                  placeholder="Rua Aspicuelta"
                />
                <View style={styles.pair}>
                  <View style={{ flex: 1 }}>
                    <AuthField
                      label="Bairro"
                      value={hood}
                      onChangeText={setHood}
                      placeholder="Vila Madalena"
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AuthField
                      label="Cidade"
                      value={city}
                      onChangeText={setCity}
                      placeholder="São Paulo"
                    />
                  </View>
                </View>
              </>
            )}
            <View style={styles.pair}>
              <View style={{ flex: 1 }}>
                <AuthField
                  label="Número"
                  value={number}
                  onChangeText={setNumber}
                  placeholder="1"
                  // "S/N" e "123-A" existem: teclado de texto.
                  autoCapitalize="characters"
                />
              </View>
              <View style={{ flex: 1 }}>
                <AuthField
                  label="Telefone"
                  value={phone}
                  onChangeText={setPhone}
                  placeholder="(11) 9..."
                  keyboardType="phone-pad"
                />
              </View>
            </View>
          </>
        ) : step === 'features' ? (
          <>
            <Title a="O QUE O TORCEDOR " b="ENCONTRA?" />
            <Label>Para assistir</Label>
            <View style={styles.chips}>
              {WATCH.map((a) => (
                <Chip
                  key={a.id}
                  label={SHORT[a.id] ?? a.label}
                  on={amenities.includes(a.id)}
                  onPress={() => toggle(a.id)}
                />
              ))}
              {amenities.includes(1) ? (
                <View
                  style={[styles.stepper, { backgroundColor: palette.card }]}
                >
                  <Text
                    style={[text(15, 'SemiBold', 1.2), { color: palette.ink }]}
                  >
                    Telas
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Menos telas"
                    hitSlop={14}
                    onPress={() => setScreens((n) => Math.max(1, n - 1))}
                  >
                    <Text
                      style={[text(18, 'Bold', 1.1), { color: palette.ink }]}
                    >
                      −
                    </Text>
                  </Pressable>
                  <Text style={[text(15, 'Bold', 1.2), { color: palette.ink }]}>
                    {screens}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Mais telas"
                    hitSlop={14}
                    onPress={() => setScreens((n) => Math.min(99, n + 1))}
                  >
                    <Text
                      style={[text(18, 'Bold', 1.1), { color: palette.ink }]}
                    >
                      +
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
            <Label>O espaço e o resto</Label>
            <View style={styles.chips}>
              {OTHERS.map((a) => (
                <Chip
                  key={a.id}
                  label={a.label}
                  on={amenities.includes(a.id)}
                  onPress={() => toggle(a.id)}
                />
              ))}
            </View>
          </>
        ) : step === 'hours' ? (
          <>
            <View accessible accessibilityRole="header">
              <Text style={[styles.title, { color: palette.ink }]}>
                QUANDO O BAR
              </Text>
              <Text
                style={[
                  styles.title,
                  { color: palette.dark ? ACID : palette.live }
                ]}
              >
                ABRE?
              </Text>
            </View>
            <Text
              style={[
                text(15, 'Regular', 1.45),
                { color: palette.muted, marginTop: -4 }
              ]}
            >
              Com o horário, a página do bar mostra “aberto agora” para quem
              está decidindo onde ver o jogo.
            </Text>
            <HoursEditor week={hours} onChange={setHours} />
            <Text
              style={[
                text(13.5, 'Regular', 1.4),
                { color: palette.muted, marginTop: -4 }
              ]}
            >
              Toque num horário para trocar. Fecha depois da meia-noite? Use a
              hora do dia seguinte, como 02:00.
            </Text>
          </>
        ) : (
          <>
            <ReviewRow
              title="Estabelecimento"
              sub={[address, phone].filter(Boolean).join(' · ')}
              onFix={() => setStep('place')}
            />
            <ReviewRow
              title="Características"
              sub={
                tags.length ? tags.join(' · ').toLowerCase() : 'nenhuma ainda'
              }
              onFix={() => setStep('features')}
            />
            <ReviewRow
              title="Horário"
              sub={
                hoursSet
                  ? weekSummary(hours)
                  : 'Não informado · você preenche depois'
              }
              onFix={() => setStep('hours')}
            />
            <View style={[styles.trial, { backgroundColor: palette.mark }]}>
              <Icon name="calendar" size={20} color={palette.ink} />
              <View style={{ flex: 1 }}>
                <Text style={[text(16, 'Bold', 1.3), { color: palette.ink }]}>
                  {trial ? `Teste grátis · ${TRIAL_DAYS} dias` : 'Plano'}
                </Text>
                <Text
                  style={[text(14, 'Regular', 1.4), { color: palette.muted }]}
                >
                  {trial
                    ? `até ${dayMonth(new Date(Date.now() + TRIAL_DAYS * 86_400_000))}, sem cartão. O plano você escolhe depois do primeiro jogo.`
                    : 'O teste grátis já foi usado neste e-mail. O bar entra no ar quando você contratar um plano, no painel do site.'}
                </Text>
              </View>
            </View>
            <Label>Depois de entrar no ar</Label>
            <View style={[styles.next, { backgroundColor: palette.card }]}>
              {[
                [
                  'Publicar o primeiro jogo',
                  '1 min · o torcedor já acha o seu bar'
                ],
                [
                  'Completar o perfil',
                  hoursSet
                    ? 'capa, descrição e oferta'
                    : 'capa, descrição, horário e oferta'
                ],
                ['Escolher o plano do teste', 'a gente indica pela sua rotina']
              ].map(([title, sub], i) => (
                <View
                  key={title}
                  style={[
                    styles.nextRow,
                    i > 0 && { borderTopWidth: 1, borderTopColor: palette.line }
                  ]}
                >
                  <View
                    style={[styles.nextNum, { backgroundColor: palette.mark }]}
                  >
                    <Text
                      style={[text(14, 'Bold', 1.1), { color: palette.ink }]}
                    >
                      {i + 1}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[text(16, 'Bold', 1.3), { color: palette.ink }]}
                    >
                      {title}
                    </Text>
                    <Text
                      style={[
                        text(14, 'Regular', 1.3),
                        { color: palette.muted }
                      ]}
                    >
                      {sub}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
            {problem ? (
              <Text
                style={[text(14, 'SemiBold', 1.4), { color: palette.live }]}
              >
                {problem}
              </Text>
            ) : null}
          </>
        )}
      </ScrollView>
      <View
        style={[
          styles.foot,
          {
            paddingBottom: insets.bottom + 10,
            ...column(20),
            backgroundColor: bg
          }
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityHint={
            step === 'place' && !placeOk
              ? 'Preencha o nome, o endereço, o bairro e a cidade'
              : undefined
          }
          disabled={(step === 'place' && !placeOk) || complete.isPending}
          onPress={() => {
            haptic.select()
            if (step === 'review') return submit()
            if (step === 'hours') setHoursSet(hours.some(Boolean))
            setStep(ORDER[index + 1] as Step)
          }}
        >
          <HardShadow color="#7f9a12" offset={4} radius={999} />
          <View
            style={[
              styles.cta,
              ((step === 'place' && !placeOk) || complete.isPending) && {
                opacity: 0.55
              }
            ]}
          >
            <Text style={[text(18, 'Bold', 1.2), { color: INK }]}>
              {step === 'welcome'
                ? 'Começar'
                : step === 'review'
                  ? complete.isPending
                    ? trial
                      ? 'Colocando no ar…'
                      : 'Salvando…'
                    : trial
                      ? 'Colocar meu bar no ar'
                      : 'Salvar e escolher o plano'
                  : 'Continuar'}
            </Text>
          </View>
        </Pressable>
        {step === 'features' || step === 'hours' ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              if (step === 'hours') setHoursSet(false)
              setStep(ORDER[index + 1] as Step)
            }}
          >
            <Text
              style={[
                text(15, 'SemiBold', 1.3),
                { color: palette.ink, textDecorationLine: 'underline' }
              ]}
            >
              Pular e preencher depois
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

/** A placa do bar (`BAR PARCEIRO · TEMPORADA 26`), que se preenche a cada passo. */
export function Plate({
  name,
  address,
  tags,
  hours,
  lit,
  today,
  plan
}: {
  name: string
  address: string | null
  tags: string[]
  /** "Aberto hoje · …"; `null` é o tracejado, sem o prop a linha não existe. */
  hours?: string | null
  lit?: 'address' | 'tags' | 'hours' | null
  today?: string
  plan?: string
}) {
  return (
    <View>
      <HardShadow color="#000" offset={5} radius={26} />
      <View style={styles.plate}>
        <DotField id="placa" radius={26} />
        <View style={styles.plateTop}>
          <Text style={styles.brand}>ONSIDE</Text>
          <Text style={styles.season}>{'BAR PARCEIRO\nTEMPORADA 26'}</Text>
        </View>
        <Text numberOfLines={1} adjustsFontSizeToFit style={styles.plateName}>
          {name}
        </Text>
        {address ? (
          <View style={[styles.plateLine, lit === 'address' && styles.lit]}>
            <Icon
              name="pin"
              size={15}
              color={lit === 'address' ? INK : '#c9c7c0'}
            />
            <Text
              numberOfLines={1}
              style={[
                text(14.5, 'Regular', 1.3),
                { color: lit === 'address' ? INK : '#c9c7c0', flex: 1 }
              ]}
            >
              {address}
            </Text>
          </View>
        ) : (
          <View style={styles.dashed}>
            <Text style={styles.dashedText}>Endereço</Text>
          </View>
        )}
        {tags.length ? (
          <View
            style={[
              styles.tags,
              lit === 'tags' && [styles.lit, { padding: 6 }]
            ]}
          >
            {tags.slice(0, 5).map((tag) => (
              <View
                key={tag}
                style={[styles.tag, lit === 'tags' && { borderColor: INK }]}
              >
                <Text
                  style={[styles.tagText, lit === 'tags' && { color: INK }]}
                >
                  {tag}
                </Text>
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.dashed}>
            <Text style={styles.dashedText}>O que tem</Text>
          </View>
        )}
        {hours === undefined ? null : hours ? (
          <View
            style={[
              styles.plateLine,
              { alignSelf: 'flex-start' },
              lit === 'hours' && styles.lit
            ]}
          >
            <Svg width={15} height={15} viewBox="0 0 24 24">
              <Circle
                cx={12}
                cy={12}
                r={9.5}
                fill={lit === 'hours' ? INK : '#c9c7c0'}
                opacity={0.3}
              />
              <Path
                d="M10.8 6h2.4v5.3l3.6 2.1-1.2 2.1-4.8-2.8z"
                fill={lit === 'hours' ? INK : '#c9c7c0'}
              />
            </Svg>
            <Text
              numberOfLines={1}
              style={[
                text(14.5, lit === 'hours' ? 'SemiBold' : 'Regular', 1.3),
                { color: lit === 'hours' ? INK : '#c9c7c0', flexShrink: 1 }
              ]}
            >
              {hours}
            </Text>
          </View>
        ) : (
          <View style={styles.dashed}>
            <Text style={styles.dashedText}>Horário</Text>
          </View>
        )}
        <View style={styles.perf} />
        <View style={styles.plateFoot}>
          <View>
            <Text style={styles.footLabel}>HOJE</Text>
            <Text style={styles.footValue}>{today ?? '—'}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.footLabel}>PLANO</Text>
            <Text style={[styles.footValue, plan ? { color: ACID } : null]}>
              {plan ?? '—'}
            </Text>
          </View>
        </View>
      </View>
    </View>
  )
}

function Title({ a, b }: { a: string; b: string }) {
  const palette = usePalette()
  return (
    <Text
      accessibilityRole="header"
      numberOfLines={1}
      adjustsFontSizeToFit
      style={[styles.title, { color: palette.ink }]}
    >
      {a}
      <Text style={{ color: palette.dark ? ACID : palette.live }}>{b}</Text>
    </Text>
  )
}

function Label({ children }: { children: string }) {
  const palette = usePalette()
  return (
    <Text style={[styles.mono, { color: palette.muted }]}>
      {children.toUpperCase()}
    </Text>
  )
}

function Chip({
  label,
  on,
  onPress
}: {
  label: string
  on: boolean
  onPress: () => void
}) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      onPress={() => {
        haptic.select()
        onPress()
      }}
      style={[
        styles.chip,
        {
          backgroundColor: on ? palette.card : palette.mark,
          borderColor: on ? palette.ink : 'transparent'
        }
      ]}
    >
      <Text style={[text(15, 'SemiBold', 1.2), { color: palette.ink }]}>
        {label}
      </Text>
    </Pressable>
  )
}

function Pitch({
  icon,
  title,
  sub
}: {
  icon: 'tv' | 'pin'
  title: string
  sub: string
}) {
  return (
    <View style={styles.promise}>
      <Icon name={icon} size={20} color={PAPER} accent={ACID} />
      <View style={{ flex: 1 }}>
        <Text style={[text(16, 'Bold', 1.3), { color: PAPER }]}>{title}</Text>
        <Text style={[text(13.5, 'Regular', 1.3), { color: '#aaa9a4' }]}>
          {sub}
        </Text>
      </View>
    </View>
  )
}

function ReviewRow({
  title,
  sub,
  onFix
}: {
  title: string
  sub: string
  onFix: () => void
}) {
  const palette = usePalette()
  return (
    <View style={[styles.review, { backgroundColor: palette.card }]}>
      <View style={{ flex: 1 }}>
        <Text style={[text(16, 'Bold', 1.3), { color: palette.ink }]}>
          {title}
        </Text>
        <Text style={[text(14, 'Regular', 1.35), { color: palette.muted }]}>
          {sub}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Corrigir ${title}`}
        hitSlop={14}
        onPress={onFix}
      >
        <Text
          style={[
            text(14.5, 'Bold', 1.3),
            { color: palette.ink, textDecorationLine: 'underline' }
          ]}
        >
          Corrigir
        </Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  top: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    height: 32
  },
  mono: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 12.5,
    letterSpacing: 1.1
  },
  progress: { height: 4, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: 4, borderRadius: 2 },
  hero: { fontFamily: 'Anton', fontSize: 46, marginVertical: -11.2 },
  title: { fontFamily: 'Anton', fontSize: 38, marginVertical: -9.2 },
  plate: {
    backgroundColor: INK,
    borderRadius: 26,
    padding: 16,
    gap: 10,
    overflow: 'hidden'
  },
  plateTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start'
  },
  brand: { fontFamily: 'Anton', fontSize: 22, color: PAPER },
  season: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 1,
    color: '#aaa9a4',
    textAlign: 'right'
  },
  plateName: {
    fontFamily: 'Anton',
    fontSize: 40,
    color: PAPER,
    textTransform: 'uppercase',
    marginVertical: -9.7
  },
  plateLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 8,
    marginHorizontal: -8
  },
  lit: { backgroundColor: ACID, borderRadius: 10 },
  dashed: {
    alignSelf: 'flex-start',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(241,238,230,.22)',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 4
  },
  dashedText: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 13,
    color: '#6b6a63'
  },
  tags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginHorizontal: -6
  },
  tag: {
    borderWidth: 1,
    borderColor: 'rgba(241,238,230,.25)',
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 3
  },
  tagText: { fontFamily: 'GeistMono-SemiBold', fontSize: 11, color: '#c9c7c0' },
  perf: {
    borderTopWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(241,238,230,.18)',
    marginTop: 4
  },
  plateFoot: { flexDirection: 'row', justifyContent: 'space-between' },
  footLabel: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 1,
    color: '#aaa9a4'
  },
  footValue: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 15,
    color: PAPER,
    marginTop: 4
  },
  promise: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    backgroundColor: '#1c1c18',
    borderRadius: 18,
    padding: 14
  },
  found: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 20,
    borderWidth: 2.5
  },
  foundCheck: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: ACID,
    alignItems: 'center',
    justifyContent: 'center'
  },
  pair: { flexDirection: 'row', gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    height: 42,
    paddingHorizontal: 16,
    borderRadius: 21,
    borderWidth: 2,
    justifyContent: 'center'
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    height: 42,
    paddingHorizontal: 16,
    borderRadius: 21
  },
  review: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 12,
    padding: 14,
    borderRadius: 18
  },
  trial: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: 18 },
  next: { borderRadius: 20, paddingHorizontal: 14 },
  nextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12
  },
  nextNum: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center'
  },
  foot: {
    position: 'absolute',
    bottom: 0,
    paddingTop: 12,
    gap: 12
  },
  cta: {
    height: 58,
    borderRadius: 999,
    backgroundColor: ACID,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10
  },
  receiptTitle: {
    fontFamily: 'Anton',
    fontSize: 44,
    textTransform: 'uppercase',
    marginVertical: -10.6,
    textAlign: 'center'
  },
  printer: {
    alignSelf: 'stretch',
    height: 34,
    borderRadius: 12,
    backgroundColor: INK,
    marginTop: 8,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 14
  },
  led: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: ACID },
  paper: {
    alignSelf: 'stretch',
    marginHorizontal: 12,
    marginTop: -16,
    backgroundColor: '#fbfaf6',
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 6,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 }
  },
  paperBrand: {
    fontFamily: 'Anton',
    fontSize: 20,
    color: INK,
    textAlign: 'center'
  },
  paperSmall: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    color: INK,
    textAlign: 'center'
  },
  paperRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  paperMono: { fontFamily: 'GeistMono-SemiBold', fontSize: 12, color: INK },
  paperRule: {
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(18,18,15,.3)',
    marginVertical: 4
  },
  paperTotal: { fontFamily: 'Anton', fontSize: 24, color: INK },
  barcode: { flexDirection: 'row', justifyContent: 'center', marginVertical: 6 }
})
