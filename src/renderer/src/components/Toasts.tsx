import { useStore } from '../store'

export function Toasts(): JSX.Element {
  const { toasts, dropToast } = useStore()
  return (
    <div className="toasts" data-testid="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={'toast ' + t.kind} onClick={() => dropToast(t.id)}>
          {t.text}
        </div>
      ))}
    </div>
  )
}
