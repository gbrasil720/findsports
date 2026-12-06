import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'

import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

import { type ImportField, type ParsedSheet, readSheet } from './crm-import'
import { Icon } from './icons'

type Sheet = Extract<ParsedSheet, { ok: true }> & { file: string }
type RowState = 'new' | 'db' | 'file'

const FIELD_LABEL: Record<ImportField, string> = {
  companyName: 'Empresa',
  contactName: 'Contato',
  role: 'Cargo',
  email: 'E-mail',
  phone: 'Telefone',
  status: 'Etapa',
  neighborhood: 'Bairro',
  city: 'Cidade',
  notes: 'Observações'
}

const ROW_LABEL: Record<RowState, string> = {
  new: 'entra',
  db: 'já cadastrado',
  file: 'repetido no arquivo'
}

/** A prévia mostra até aqui; o resto entra igual. */
const PREVIEW_ROWS = 100

/**
 * "Importar planilha": CSV arrastado ou escolhido, a prévia com o que entra e
 * o que é repetido (o servidor confere contra a base) e a gravação.
 */
export function ImportLeads({ className = 'hd-btn' }: { className?: string }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [rows, setRows] = useState<RowState[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const [accorise, setAccorise] = useState(false)

  const preview = useMutation(
    trpc.houdiniCrm.import.mutationOptions({
      onSuccess: (result) => setRows(result.rows),
      onError: (err) =>
        setError(
          getUserFacingMessage(err, 'Não foi possível conferir a planilha.')
        )
    })
  )
  const save = useMutation(
    trpc.houdiniCrm.import.mutationOptions({
      onSuccess: async ({ inserted }) => {
        toast.success(
          inserted === 1
            ? '1 cliente importado.'
            : `${inserted.toLocaleString('pt-BR')} clientes importados.`
        )
        dialog.current?.close()
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: trpc.houdiniCrm.pathKey()
          }),
          queryClient.invalidateQueries({ queryKey: trpc.grimorio.pathKey() })
        ])
      },
      onError: (err) =>
        toast.error(getUserFacingMessage(err, 'Não foi possível importar.'))
    })
  )

  function reset() {
    setSheet(null)
    setRows(null)
    setError(null)
    setAccorise(false)
    preview.reset()
  }

  async function pick(file: File | undefined) {
    if (!file) return
    reset()
    if (/\.(xlsx|xls|ods|numbers)$/i.test(file.name)) {
      setError(
        'Esse arquivo é de planilha, não CSV. Salve como CSV (no Excel: Arquivo › Salvar como › CSV) e escolha de novo.'
      )
      return
    }
    const read = readSheet(await file.text())
    if (!read.ok) {
      setError(read.error)
      return
    }
    setSheet({ ...read, file: file.name })
    if (read.leads.length) preview.mutate({ leads: read.leads, dryRun: true })
  }

  const fresh = rows?.filter((r) => r === 'new').length ?? 0
  const inDb = rows?.filter((r) => r === 'db').length ?? 0
  const inFile = rows?.filter((r) => r === 'file').length ?? 0
  const mapped = sheet
    ? (Object.keys(sheet.columns) as ImportField[]).map((f) => FIELD_LABEL[f])
    : []

  return (
    <>
      <button
        type="button"
        className={className}
        aria-haspopup="dialog"
        onClick={() => {
          reset()
          dialog.current?.showModal()
        }}
      >
        Importar planilha
      </button>
      <dialog
        ref={dialog}
        className="hd-confirm hd-imp"
        aria-labelledby={titleId}
        onClose={reset}
      >
        <h2 id={titleId}>Importar planilha</h2>
        {!sheet ? (
          <>
            <p>
              Um CSV com o cabeçalho na primeira linha: empresa (a única
              obrigatória), contato, cargo, e-mail, telefone, etapa, bairro,
              cidade e observações. Quem já
              está cadastrado (mesmo telefone, e-mail ou empresa e contato) não
              entra de novo.
            </p>
            <label
              className="hd-imp-drop"
              data-over={over || undefined}
              onDragOver={(event) => {
                event.preventDefault()
                setOver(true)
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(event) => {
                event.preventDefault()
                setOver(false)
                void pick(event.dataTransfer.files[0])
              }}
            >
              <Icon name="doc" size={22} />
              <b>Arraste o arquivo aqui</b>
              <span>ou toque para escolher</span>
              <input
                type="file"
                accept=".csv,text/csv"
                className="hd-sr"
                aria-label="Arquivo CSV"
                onChange={(event) => {
                  void pick(event.target.files?.[0])
                  event.target.value = ''
                }}
              />
            </label>
            {error ? (
              <p className="hd-imp-error" role="alert">
                {error}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <p className="hd-imp-file">
              <b>{sheet.file}</b>
              <span>
                Colunas: {mapped.join(', ')}
                {sheet.ignored.length
                  ? `. Ficam de fora: ${sheet.ignored.join(', ')}`
                  : ''}
              </span>
            </p>
            {error ? (
              <p className="hd-imp-error" role="alert">
                {error}
              </p>
            ) : rows ? (
              <>
                <dl className="hd-bares-stats hd-imp-stats">
                  <div>
                    <dt>entram</dt>
                    <dd>{fresh.toLocaleString('pt-BR')}</dd>
                  </div>
                  <div>
                    <dt>já cadastrados</dt>
                    <dd>{inDb.toLocaleString('pt-BR')}</dd>
                  </div>
                  <div>
                    <dt>repetidos no arquivo</dt>
                    <dd>{inFile.toLocaleString('pt-BR')}</dd>
                  </div>
                </dl>
                {sheet.incomplete ? (
                  <p className="hd-small" style={{ margin: 0 }}>
                    {sheet.incomplete === 1
                      ? '1 linha sem empresa fica de fora.'
                      : `${sheet.incomplete} linhas sem empresa ficam de fora.`}
                  </p>
                ) : null}
                <ul className="hd-imp-rows" aria-label="Prévia">
                  {sheet.leads.slice(0, PREVIEW_ROWS).map((lead, i) => (
                    <li
                      // biome-ignore lint/suspicious/noArrayIndexKey: a linha do arquivo é a identidade
                      key={i}
                      data-state={rows[i]}
                    >
                      <span className="hd-imp-name">
                        <b>{lead.companyName}</b>
                        {lead.contactName ? ` · ${lead.contactName}` : ''}
                      </span>
                      <span className="hd-imp-tag">
                        {ROW_LABEL[rows[i] ?? 'new']}
                      </span>
                    </li>
                  ))}
                </ul>
                {sheet.leads.length > PREVIEW_ROWS ? (
                  <p className="hd-small" style={{ margin: 0 }}>
                    Mostrando {PREVIEW_ROWS} de{' '}
                    {sheet.leads.length.toLocaleString('pt-BR')} linhas.
                  </p>
                ) : null}
                <label className="hd-imp-check">
                  <input
                    type="checkbox"
                    checked={accorise}
                    onChange={(event) => setAccorise(event.target.checked)}
                  />
                  Veio do Accorise
                </label>
              </>
            ) : sheet.leads.length ? (
              <p className="hd-small" style={{ margin: 0 }}>
                Conferindo quem já está cadastrado…
              </p>
            ) : (
              <p className="hd-imp-error" role="alert">
                Nenhuma linha tem empresa.
              </p>
            )}
          </>
        )}
        <div className="hd-confirm-actions">
          {sheet ? (
            <button type="button" className="hd-btn" onClick={reset}>
              Outro arquivo
            </button>
          ) : null}
          <button
            type="button"
            className="hd-btn"
            onClick={() => dialog.current?.close()}
          >
            Cancelar
          </button>
          {sheet && rows ? (
            <button
              type="button"
              className="hd-btn hd-btn-primary"
              disabled={!fresh || save.isPending}
              onClick={() =>
                save.mutate({
                  leads: sheet.leads.filter((_, i) => rows[i] === 'new'),
                  source: accorise ? 'accorise' : 'import'
                })
              }
            >
              {save.isPending
                ? 'Importando…'
                : fresh === 1
                  ? 'Importar 1 cliente'
                  : `Importar ${fresh.toLocaleString('pt-BR')} clientes`}
            </button>
          ) : null}
        </div>
      </dialog>
    </>
  )
}
