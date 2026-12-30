import { type PropsWithChildren, useState } from 'react'
import { useActions, useHaptics, useTranslation } from 'superwall/hooks'
import { Notice } from '../notice'
import './theme.css'

export default function Layout({ children }: PropsWithChildren) {
  const { close, restore } = useActions()
  const { t } = useTranslation()
  const haptics = useHaptics()
  const [notice, setNotice] = useState<string>()

  const restorePurchases = async () => {
    haptics.light()
    setNotice(undefined)
    const { status } = await restore()
    if (status === 'restored') haptics.success()
    setNotice(t(status === 'restored' ? 'restore.done' : 'restore.failed'))
  }

  return (
    <Notice value={{ notice, setNotice }}>
      <div className="shell">
        <header className="header">
          <button
            type="button"
            className="header-button"
            aria-label={t('header.close')}
            onClick={() => {
              haptics.light()
              close()
            }}
          >
            <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
              <path
                d="m3 3 12 12M15 3 3 15"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className="header-button"
            onClick={restorePurchases}
          >
            {t('header.restore')}
          </button>
        </header>
        {children}
      </div>
    </Notice>
  )
}
