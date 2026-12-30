import type { PropsWithChildren } from 'react'

/** A pílula acid do app, uma por tela (`.buy` em design/base.css). */
export function BuyButton({
  onClick,
  children
}: PropsWithChildren<{ onClick: () => void }>) {
  return (
    <button type="button" className="buy" onClick={onClick}>
      <span className="buy-face">{children}</span>
    </button>
  )
}
