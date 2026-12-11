import { NameTagControls } from '../editor/NameTagControls'
import { CscGuidance } from '../editor/CscGuidance'
import { PhotoInspector } from './PhotoInspector'
import { ResolutionNotice } from '../editor/ResolutionNotice'
import {
  FileImage,
  FileText,
  Printer,
  ZoomIn,
  ZoomOut,
  LayoutGrid,
  Square,
  Type,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { NumberField } from './NumberField'
import { cuttingGuides } from '../../lib/geometry/guides'
import { layoutMixedSheet, type SheetPhoto } from '../../lib/geometry/mixed'
import { mmToPx } from '../../lib/units'
import { PAPERS } from '../../lib/units/papers'
import { effectivePpi } from '../../lib/geometry/resolution'
import { canvasToBlob, renderPhoto } from '../../services/image-processing/render'
import type { BorderStyle, PhotoSize, SheetSettings, Transform } from '../../types'

const borders: { value: BorderStyle; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'thin-gray', label: 'Gray' },
  { value: 'thin-black', label: 'Thin' },
  { value: 'medium-black', label: 'Medium' },
  { value: 'double-black', label: 'Double' },
  { value: 'white-inset', label: 'White' },
]
interface Props {
  photos: SheetPhoto[]
  onPhotosChange: (photos: SheetPhoto[]) => void
  photoId: number
  onAddPhoto: () => void
  onEditPhoto: (id: number, quantity: number) => Promise<void>
  image: ImageBitmap
  size: PhotoSize
  transform: Transform
  onTransformChange: (transform: Transform) => void
  settings: SheetSettings
  onSettingsChange: (settings: SheetSettings) => void
}

export function ExportPanel({
  photos,
  onPhotosChange,
  photoId,
  onAddPhoto,
  onEditPhoto,
  image,
  size,
  transform,
  onTransformChange,
  settings,
  onSettingsChange,
}: Props) {
  const [page, setPage] = useState(0)
  const [layoutView, setLayoutView] = useState<'photos' | 'paper'>('photos')
  const [tool, setTool] = useState<'layout' | 'border' | 'name' | 'download'>('layout')
  const [busy, setBusy] = useState(false)
  const [chooseDownload, setChooseDownload] = useState(false)
  const [error, setError] = useState('')
  const [previewZoom, setPreviewZoom] = useState(100)
  const [inspecting, setInspecting] = useState<SheetPhoto | null>(null)
  const pan = useRef<{ pointer: number; x: number; y: number; left: number; top: number } | null>(
    null,
  )
  const previewUrl = useMemo(
    () => renderPhoto(image, image.width, image.height, size, transform).toDataURL('image/png'),
    [image, size, transform],
  )
  const currentPhoto = { id: photoId, data: previewUrl, size, quantity: settings.quantity }
  const collection = photos.some((photo) => photo.id === photoId)
    ? photos.map((photo) => (photo.id === photoId ? currentPhoto : photo))
    : [...photos, currentPhoto]
  const layout = layoutMixedSheet(settings, collection)
  const totalCopies = collection.reduce((sum, photo) => sum + photo.quantity, 0)
  const set = <K extends keyof SheetSettings>(key: K, value: SheetSettings[K]) =>
    onSettingsChange({ ...settings, [key]: value })
  const currentPage = Math.min(page, Math.max(0, layout.pages - 1))
  const getCanvas = () => renderPhoto(image, image.width, image.height, size, transform)
  async function runExport(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch {
      setError('Could not prepare the download. Please retry. Your photo is still available.')
    } finally {
      setBusy(false)
    }
  }
  const download = (type: 'image/png' | 'image/jpeg') =>
    runExport(async () => {
      const blob = await canvasToBlob(getCanvas(), type)
      save(blob, `IDReady-${size.id}.${type === 'image/png' ? 'png' : 'jpg'}`)
    })
  const pdf = () =>
    runExport(async () => {
      const { createMixedSheetPdf } = await import('../../services/export/pdf')
      createMixedSheetPdf(collection, settings).save(`IDReady-${settings.paper.id}.pdf`)
    })
  const addPhoto = () => {
    onPhotosChange(collection)
    onAddPhoto()
  }
  return (
    <div className="export-layout">
      {inspecting && (
        <PhotoInspector
          src={inspecting.data}
          ratio={inspecting.size.widthMm / inspecting.size.heightMm}
          onClose={() => setInspecting(null)}
        />
      )}
      <div className="export-photo-toolbar" aria-label="Photos on this sheet">
        <div>
          <strong>
            {collection.length} {collection.length === 1 ? 'photo' : 'photos'} on this sheet
          </strong>
          <span>
            {totalCopies} {totalCopies === 1 ? 'copy' : 'copies'} · Each photo can have its own size
            and copy count.
          </span>
        </div>
        <button className="button secondary" disabled={collection.length >= 20} onClick={addPhoto}>
          Add another photo
        </button>
      </div>
      <div className="export-grid">
        <section className="sheet-area export-preview" aria-label="Printable sheet preview">
          <div className="review-view-switch">
            <button
              className="button secondary"
              aria-haspopup="dialog"
              onClick={() =>
                setInspecting({ id: photoId, data: previewUrl, size, quantity: settings.quantity })
              }
            >
              View photo up close
            </button>
          </div>
          <div className="sheet-preview-content">
            <div className="preview-zoom-toolbar" role="group" aria-label="Print preview zoom">
              <button
                className="icon-button"
                aria-label="Zoom out print preview"
                disabled={previewZoom <= 100}
                onClick={() => setPreviewZoom((value) => Math.max(100, value - 25))}
              >
                <ZoomOut />
              </button>
              <output aria-live="polite">{previewZoom === 100 ? 'Fit' : `${previewZoom}%`}</output>
              <button
                className="icon-button"
                aria-label="Zoom in print preview"
                disabled={previewZoom >= 300}
                onClick={() => setPreviewZoom((value) => Math.min(300, value + 25))}
              >
                <ZoomIn />
              </button>
              <button className="button quiet" onClick={() => setPreviewZoom(100)}>
                Fit page
              </button>
            </div>
            <div
              className={`sheet-zoom-viewport ${previewZoom > 100 ? 'is-zoomed' : ''}`}
              tabIndex={0}
              role="region"
              aria-label="Sheet preview. When zoomed, drag or scroll to inspect the page."
              onPointerDown={(event) => {
                if (previewZoom <= 100 || !event.isPrimary || event.button !== 0) return
                const viewport = event.currentTarget
                pan.current = {
                  pointer: event.pointerId,
                  x: event.clientX,
                  y: event.clientY,
                  left: viewport.scrollLeft,
                  top: viewport.scrollTop,
                }
                viewport.setPointerCapture(event.pointerId)
                viewport.dataset.dragging = 'true'
              }}
              onPointerMove={(event) => {
                const start = pan.current
                if (!start || start.pointer !== event.pointerId) return
                event.currentTarget.scrollLeft = start.left - (event.clientX - start.x)
                event.currentTarget.scrollTop = start.top - (event.clientY - start.y)
              }}
              onPointerUp={(event) => {
                pan.current = null
                delete event.currentTarget.dataset.dragging
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                  event.currentTarget.releasePointerCapture(event.pointerId)
              }}
              onPointerCancel={(event) => {
                pan.current = null
                delete event.currentTarget.dataset.dragging
              }}
              onLostPointerCapture={(event) => {
                pan.current = null
                delete event.currentTarget.dataset.dragging
              }}
            >
              <div
                className="sheet"
                style={{
                  aspectRatio: `${layout.pageWidth}/${layout.pageHeight}`,
                  width: `calc(min(100cqw - 24px, var(--sheet-fit-height) * ${layout.pageWidth / layout.pageHeight}) * ${previewZoom / 100})`,
                }}
              >
                {layout.items
                  .filter((i) => i.page === currentPage)
                  .map((i, n) => (
                    <div
                      key={n}
                      className="sheet-photo"
                      style={{
                        left: `${(i.x / layout.pageWidth) * 100}%`,
                        top: `${(i.y / layout.pageHeight) * 100}%`,
                        width: `${(i.width / layout.pageWidth) * 100}%`,
                        height: `${(i.height / layout.pageHeight) * 100}%`,
                        backgroundImage: `url(${i.photo.data})`,
                      }}
                    />
                  ))}
                {settings.cuttingGuides && (
                  <svg
                    className="sheet-cut-guides"
                    viewBox={`0 0 ${layout.pageWidth} ${layout.pageHeight}`}
                    aria-hidden="true"
                  >
                    {layout.items
                      .filter((item) => item.page === currentPage)
                      .flatMap((item) => cuttingGuides(item, settings.gapMm, settings.marginMm))
                      .map((line, index) => (
                        <line key={index} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} />
                      ))}
                  </svg>
                )}
              </div>
            </div>
            <div className="sheet-page-controls">
              {layout.pages > 1 && (
                <button
                  className="button quiet"
                  disabled={currentPage === 0}
                  onClick={() => setPage(currentPage - 1)}
                >
                  Previous
                </button>
              )}
              <p className="preview-caption" aria-live="polite">
                Page {layout.pages ? currentPage + 1 : 0} of {layout.pages} ·{' '}
                {layout.items.filter((item) => item.page === currentPage).length} copies on this
                page
              </p>
              {layout.pages > 1 && (
                <button
                  className="button quiet"
                  disabled={currentPage >= layout.pages - 1}
                  onClick={() => setPage(currentPage + 1)}
                >
                  Next
                </button>
              )}
            </div>
          </div>
        </section>
        <aside className="controls export-controls">
          {size.id === 'csc' && <CscGuidance digitalTag={!!transform.nameTag?.enabled} />}
          <ResolutionNotice image={image} size={size} zoom={transform.zoom} />
          <div className="editor-tools" role="group" aria-label="Export tools">
            {(
              [
                { id: 'layout', label: 'Layout', Icon: LayoutGrid },
                { id: 'border', label: 'Border', Icon: Square },
                { id: 'name', label: 'Name tag', Icon: Type },
                { id: 'download', label: 'Print info', Icon: Printer },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={tool === id}
                aria-controls={`export-tool-${id}`}
                onClick={() => setTool(id)}
              >
                <Icon />
                <span>{label}</span>
              </button>
            ))}
          </div>
          <div className="export-controls-scroll">
            <div id="export-tool-layout" className="editor-tool-panel" hidden={tool !== 'layout'}>
              <section>
                <label>
                  Paper
                  <select
                    value={settings.paper.id}
                    onChange={(e) =>
                      set('paper', PAPERS.find((paper) => paper.id === e.target.value) ?? PAPERS[0])
                    }
                  >
                    {(['Document', 'Photo'] as const).map((group) => (
                      <optgroup key={group} label={`${group} paper`}>
                        {PAPERS.filter((paper) => paper.group === group).map((paper) => (
                          <option key={paper.id} value={paper.id}>
                            {paper.label} · {paper.widthMm} × {paper.heightMm} mm
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
                <div className="layout-view-tabs" role="group" aria-label="Layout settings">
                  <button
                    className="button secondary"
                    aria-pressed={layoutView === 'photos'}
                    onClick={() => setLayoutView('photos')}
                  >
                    Photos
                  </button>
                  <button
                    className="button secondary"
                    aria-pressed={layoutView === 'paper'}
                    onClick={() => setLayoutView('paper')}
                  >
                    Paper settings
                  </button>
                </div>
                <div className="mixed-photo-list" hidden={layoutView !== 'photos'}>
                  <h3>Photos on this sheet</h3>
                  <p>Edit or inspect a photo below. Each keeps its own size and copy count.</p>
                  {collection.map((photo, index) => (
                    <div className="mixed-photo-row" key={photo.id}>
                      <img src={photo.data} alt={`Photo ${index + 1}`} />
                      <div>
                        <strong>
                          Photo {index + 1}
                          {photo.id === photoId ? ' (editing)' : ''}
                        </strong>
                        <p>
                          {photo.size.widthMm} × {photo.size.heightMm} mm
                        </p>
                        <label>
                          Photo {index + 1} copies
                          <NumberField
                            min={1}
                            max={100}
                            step={1}
                            value={photo.quantity}
                            onCommit={(quantity) =>
                              photo.id === photoId
                                ? set('quantity', quantity)
                                : onPhotosChange(
                                    photos.map((item) =>
                                      item.id === photo.id ? { ...item, quantity } : item,
                                    ),
                                  )
                            }
                          />
                        </label>
                        <div className="photo-row-actions">
                          <button
                            className="button quiet"
                            aria-label={`Edit photo ${index + 1}`}
                            onClick={() => {
                              onPhotosChange(collection)
                              void onEditPhoto(photo.id, photo.quantity)
                            }}
                          >
                            Edit
                          </button>
                          <button
                            className="button quiet"
                            aria-label={`Inspect photo ${index + 1}`}
                            onClick={() => setInspecting(photo)}
                          >
                            Inspect
                          </button>
                        </div>
                      </div>
                      {photo.id !== photoId && (
                        <button
                          className="button quiet"
                          aria-label={`Remove photo ${index + 1}`}
                          onClick={() => {
                            if (window.confirm('Remove this photo from the sheet?'))
                              onPhotosChange(photos.filter((item) => item.id !== photo.id))
                          }}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                  <p>Add up to 20 photos using the button above.</p>
                </div>
                <div className="paper-settings" hidden={layoutView !== 'paper'}>
                  <h2>Paper settings</h2>
                  <p>Choose paper, spacing and cutting guides.</p>
                  <div className="field-row">
                    <label>
                      Orientation
                      <select
                        value={settings.orientation}
                        onChange={(e) =>
                          set('orientation', e.target.value as 'portrait' | 'landscape')
                        }
                      >
                        <option value="portrait">Portrait</option>
                        <option value="landscape">Landscape</option>
                      </select>
                    </label>
                  </div>
                  <div className="field-row">
                    <label>
                      Gap (mm)
                      <NumberField
                        min={0}
                        max={20}
                        step={0.1}
                        value={settings.gapMm}
                        onCommit={(value) => set('gapMm', value)}
                      />
                    </label>
                  </div>
                  <details className="export-spacing">
                    <summary>Margins & cutting guides</summary>
                    <div className="details-body">
                      <label>
                        Safe margin (mm)
                        <NumberField
                          min={3}
                          max={30}
                          step={0.1}
                          value={settings.marginMm}
                          onCommit={(value) => set('marginMm', value)}
                        />
                      </label>
                      <p>Space around the edge of the paper.</p>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={settings.cuttingGuides}
                          onChange={(e) => set('cuttingGuides', e.target.checked)}
                        />
                        Add cutting guides outside photos
                      </label>
                    </div>
                  </details>
                </div>
                {layout.unfit.length > 0 && (
                  <div className="notice error" role="alert">
                    Some photos do not fit. Try larger paper or smaller margins. PDF download is
                    disabled until every photo fits.
                  </div>
                )}
                {layout.pages > 1 && (
                  <div className="notice" role="status">
                    Your {totalCopies} copies will use {layout.pages} pages.
                  </div>
                )}
              </section>
            </div>
            <div id="export-tool-border" className="editor-tool-panel" hidden={tool !== 'border'}>
              <section>
                <h2>Photo border</h2>{' '}
                <fieldset className="border-picker">
                  <legend>Photo border</legend>
                  <div className="border-options">
                    {borders.map((border) => (
                      <label
                        key={border.value}
                        className={`border-option ${(transform.borderStyle ?? 'none') === border.value ? 'selected' : ''}`}
                      >
                        <input
                          type="radio"
                          name="photo-border"
                          value={border.value}
                          checked={(transform.borderStyle ?? 'none') === border.value}
                          onChange={() =>
                            onTransformChange({ ...transform, borderStyle: border.value })
                          }
                        />
                        <span className={`border-swatch swatch-${border.value}`} aria-hidden="true">
                          <span />
                        </span>
                        <span>{border.label}</span>
                      </label>
                    ))}
                  </div>
                  <p>Applied inside each photo, including PNG and JPEG downloads.</p>
                </fieldset>
              </section>
            </div>
            <div id="export-tool-name" className="editor-tool-panel" hidden={tool !== 'name'}>
              <NameTagControls transform={transform} onChange={onTransformChange} />
            </div>
            <div
              id="export-tool-download"
              className="editor-tool-panel"
              hidden={tool !== 'download'}
            >
              <section className="final-review-summary">
                <h2>Photo details</h2>
                <dl>
                  <dt>Print dimensions</dt>
                  <dd>
                    {size.widthMm} × {size.heightMm} mm
                  </dd>
                  <dt>Download pixels</dt>
                  <dd>
                    {mmToPx(size.widthMm)} × {mmToPx(size.heightMm)} px
                  </dd>
                  <dt>Estimated source detail</dt>
                  <dd>
                    {Math.round(effectivePpi(image.width, image.height, size, transform.zoom))} PPI
                  </dd>
                  <dt>Border</dt>
                  <dd>
                    {
                      borders.find((border) => border.value === (transform.borderStyle ?? 'none'))
                        ?.label
                    }
                  </dd>
                  <dt>Name tag</dt>
                  <dd>
                    {transform.nameTag?.enabled &&
                    (transform.nameTag.name.trim() || transform.nameTag.secondLine.trim())
                      ? 'Included'
                      : 'Off'}
                  </dd>
                </dl>
                <p>
                  Review text and framing yourself. Resolution estimates do not guarantee sharpness
                  or official acceptance.
                </p>
              </section>
              <section>
                <h2>Printable sheet</h2>
                <p>Download the PDF for exact physical dimensions. Print at Actual size / 100%.</p>
              </section>
              <details className="print-check">
                <summary>
                  <Printer />
                  Print setup
                </summary>
                <div className="details-body">
                  <p>
                    Download a test for {settings.paper.label} ({settings.orientation}). Print at
                    Actual size / 100%, with Fit to page off. Both sides of the test square must
                    measure 50 mm.
                  </p>
                  <button
                    className="button secondary full"
                    disabled={busy}
                    onClick={() =>
                      void runExport(async () => {
                        const { createCalibrationPdf } =
                          await import('../../services/export/calibration')
                        createCalibrationPdf(settings).save(
                          `IDReady-calibration-${settings.paper.id}.pdf`,
                        )
                      })
                    }
                  >
                    Download calibration PDF
                  </button>
                  <p>This test contains no photo and does not change your layout or crop.</p>
                  <h3>Printing tips</h3>
                  <ol>
                    <li>Select {settings.paper.label} paper.</li>
                    <li>Choose Actual size / 100%.</li>
                    <li>Turn off Fit to page.</li>
                    <li>Choose the correct paper type and quality.</li>
                  </ol>
                  <p>
                    <strong>Epson L3210:</strong> Download the PDF, transfer it to a computer
                    connected to the printer by USB, and print at 100%.
                  </p>
                </div>
              </details>
            </div>
          </div>
        </aside>
      </div>
      <div className="export-download-bar">
        <div>
          <strong>
            {layout.pages && !layout.unfit.length ? 'Ready to print' : 'Adjust sheet settings'}
          </strong>
          <p>
            {settings.paper.label} · {collection.length}{' '}
            {collection.length === 1 ? 'photo' : 'photos'} · {totalCopies} copies · 300 DPI ·{' '}
            {layout.pages} {layout.pages === 1 ? 'page' : 'pages'}
          </p>
          <p>Print at Actual size / 100%.</p>
          {error && (
            <p className="export-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <button className="button primary" disabled={busy} onClick={() => setChooseDownload(true)}>
          <FileText />
          {busy ? 'Preparing download…' : 'Download'}
        </button>
      </div>
      {chooseDownload && (
        <DownloadChoices
          canDownloadPdf={!!layout.items.length && !layout.unfit.length}
          onClose={() => setChooseDownload(false)}
          onPdf={() => {
            setChooseDownload(false)
            void pdf()
          }}
          onImage={(type) => {
            setChooseDownload(false)
            void download(type)
          }}
        />
      )}
    </div>
  )
}

function DownloadChoices({
  canDownloadPdf,
  onClose,
  onPdf,
  onImage,
}: {
  canDownloadPdf: boolean
  onClose: () => void
  onPdf: () => void
  onImage: (type: 'image/png' | 'image/jpeg') => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="download-choices"
      aria-labelledby="download-choices-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <h2 id="download-choices-title">Choose a download</h2>
      <p>Choose a printable sheet or the currently edited photo.</p>
      <button className="button primary full" disabled={!canDownloadPdf} onClick={onPdf}>
        <FileText /> Download PDF
      </button>
      <p>
        {canDownloadPdf
          ? 'PDF includes all photos and copies on the sheet.'
          : 'Some photos do not fit. Adjust the paper or margins to download a PDF.'}
      </p>
      <div className="button-pair">
        <button className="button secondary" onClick={() => onImage('image/png')}>
          <FileImage /> PNG
        </button>
        <button className="button secondary" onClick={() => onImage('image/jpeg')}>
          <FileImage /> JPEG
        </button>
      </div>
      <p>PNG and JPEG contain only the current photo.</p>
      <button className="button quiet" autoFocus onClick={onClose}>
        Cancel
      </button>
    </dialog>
  )
}

function save(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
