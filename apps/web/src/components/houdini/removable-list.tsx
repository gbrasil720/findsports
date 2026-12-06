import { useState } from 'react'

import { Confirm } from './confirm'

/**
 * Lista de nomes com "Remover" e confirmação: os tipos de tarefa e as
 * categorias da agenda. `kept` não sai (com a linha do porquê), e a última
 * também não, porque a lista não pode ficar vazia.
 */
export function RemovableList({
  label,
  items,
  kept,
  confirmText,
  busy,
  onRemove
}: {
  label: string
  items: readonly string[]
  kept?: { item: string; note: string }
  confirmText: (item: string) => string
  busy: boolean
  onRemove: (item: string) => void
}) {
  const [asking, setAsking] = useState<string | null>(null)
  return (
    <>
      <ul
        aria-label={label}
        style={{ margin: 0, padding: 0, listStyle: 'none' }}
      >
        {items.map((item) => (
          <li key={item} className="hd-row">
            <span className="what">{item}</span>
            <span className="end">
              {item === kept?.item ? (
                <span className="hd-small">{kept.note}</span>
              ) : items.length > 1 ? (
                <button
                  type="button"
                  className="hd-btn is-sm"
                  aria-label={`Remover ${item}`}
                  disabled={busy}
                  onClick={() => setAsking(item)}
                >
                  Remover
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {asking ? (
        <Confirm
          text={confirmText(asking)}
          confirmLabel={`Remover ${asking}`}
          busy={busy}
          onConfirm={() => {
            onRemove(asking)
            setAsking(null)
          }}
          onCancel={() => setAsking(null)}
        />
      ) : null}
    </>
  )
}
