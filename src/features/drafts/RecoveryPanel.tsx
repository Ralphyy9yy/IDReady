import { useEffect, useState } from 'react'
import type { StoredDraft } from '../../types'

interface Props {
  recoveries: StoredDraft[]
  onRestore: (id: string) => void
  onDiscard: (id: string) => Promise<void>
  onClearAll: () => Promise<void>
}

export function RecoveryPanel({ recoveries, onRestore, onDiscard, onClearAll }: Props) {
  if (!recoveries.length) return null
  return (
    <section className="recovery-panel" aria-label="Recover previous work">
      <details>
        <summary>
          <strong>Recover previous work</strong>
          <span>
            {recoveries.length} {recoveries.length === 1 ? 'copy' : 'copies'} on this device
          </span>
        </summary>
        <div className="recovery-content">
          <p>Applied edits were saved locally. Unapplied cleanup strokes are not included.</p>
          <div className="recovery-list">
            {recoveries.map((item) => {
              const count = item.sheet?.photos.length ?? 1
              return (
                <div className="recovery-item" key={item.id}>
                  <RecoveryThumbnail blob={item.thumbnail ?? item.processed ?? item.photo} />
                  <div className="recovery-info">
                    <strong>
                      {count} {count === 1 ? 'photo' : 'photos'}
                    </strong>
                    <span>Saved {new Date(item.updatedAt ?? item.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="recovery-actions">
                    <button className="button secondary" onClick={() => onRestore(item.id)}>
                      Restore recovery
                    </button>
                    <button className="button quiet" onClick={() => void onDiscard(item.id)}>
                      Discard recovery
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          {recoveries.length > 1 && (
            <button className="button quiet recovery-clear" onClick={() => void onClearAll()}>
              Discard all recoveries
            </button>
          )}
        </div>
      </details>
    </section>
  )
}

function RecoveryThumbnail({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return <img className="recovery-thumbnail" src={url || undefined} alt="Recovery preview" />
}
