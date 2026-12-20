import { Camera, ChevronLeft, ChevronRight, ImagePlus, Lock, Save, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { CameraDialog } from './features/capture/CameraDialog'
import { useClipboardImage } from './features/capture/useClipboardImage'
import { usePhotoImport } from './features/capture/usePhotoImport'
import { useUnsavedChangesWarning } from './features/drafts/useUnsavedChangesWarning'
import { AppHeader } from './components/layout/AppHeader'
import { Background } from './components/layout/Background'
import { Editor } from './features/editor/Editor'
import { ExportPanel } from './features/export/ExportPanel'
import type { SheetPhoto } from './lib/geometry/mixed'
import { getOfflineState } from './features/offline/offline'
import { SettingsDialog } from './features/offline/SettingsDialog'
import { decodeImage, renderPhoto, canvasToBlob } from './services/image-processing/render'
import {
  deleteDraft,
  getDraft,
  listDrafts,
  listRecoveries,
  RECOVERY_PREFIX,
  saveDraft,
} from './services/storage/db'
import { DraftGallery } from './features/drafts/DraftGallery'
import { RecoveryPanel } from './features/drafts/RecoveryPanel'
import { PairBuilder } from './features/editor/PairBuilder'
import { CustomSize } from './features/editor/CustomSize'
import { defaultSheetSettings, sameAsaPair } from './features/drafts/state'
import type { AsaPair, SheetSettings, StoredDraft, PhotoSize, Stage, Transform } from './types'

const SIZES: PhotoSize[] = [
  { id: '1x1', label: '1 × 1 inch', widthMm: 25.4, heightMm: 25.4 },
  { id: '2x2', label: '2 × 2 inches', widthMm: 50.8, heightMm: 50.8 },
  { id: '35x45', label: 'Passport size (PH) · 35 × 45 mm', widthMm: 35, heightMm: 45 },
  { id: 'csc', label: 'CSC · 35 × 45 mm (size only)', widthMm: 35, heightMm: 45 },
  { id: 'prc-online', label: 'PRC online · 2 × 2 inches', widthMm: 50.8, heightMm: 50.8 },
  { id: '1-5x1-5', label: '1½ × 1½ inches', widthMm: 38.1, heightMm: 38.1 },
  { id: '1x1-5', label: '1 × 1½ inches', widthMm: 25.4, heightMm: 38.1 },
  { id: 'asa', label: 'ASA · 3 × 1.4 inches (landscape)', widthMm: 76.2, heightMm: 35.56 },
  { id: 'wallet', label: 'Wallet · 2½ × 3½ inches', widthMm: 63.5, heightMm: 88.9 },
]
interface SavedState {
  photo: Blob
  processed?: Blob
  edits: string
  savedAt: number
  pair?: AsaPair
  collection?: string
}
const editKey = (size: PhotoSize, transform: Transform, sheetSettings: SheetSettings) =>
  JSON.stringify({ size, transform, sheetSettings })
const initialTransform: Transform = {
  x: 0,
  y: 0,
  zoom: 1,
  rotation: 0,
  brightness: 100,
  contrast: 100,
  borderStyle: 'none',
}

export default function App() {
  const input = useRef<HTMLInputElement>(null)
  const job = useRef(0)
  const [drafts, setDrafts] = useState<StoredDraft[]>([])
  const [recoveries, setRecoveries] = useState<StoredDraft[]>([])
  const recoveryId = useRef(RECOVERY_PREFIX + crypto.randomUUID())
  const [recoveryStatus, setRecoveryStatus] = useState('')
  const [activeDraft, setActiveDraft] = useState<string>()
  const [stage, setStage] = useState<Stage>('add')
  const [camera, setCamera] = useState(false)
  const [sourceBlob, setSourceBlob] = useState<Blob>()
  const [original, setOriginal] = useState<ImageBitmap>()
  const [image, setImage] = useState<ImageBitmap>()
  const [processedBlob, setProcessedBlob] = useState<Blob>()
  const [size, setSize] = useState(SIZES[2])
  const [transform, setTransform] = useState(initialTransform)
  const [error, setError] = useState('')
  const [processing, setProcessing] = useState(false)
  const [bgError, setBgError] = useState('')
  const [showOriginal, setShowOriginal] = useState(false)
  const [settings, setSettings] = useState(false)
  const [offlineReady, setOfflineReady] = useState(false)
  const [draft, setDraft] = useState(false)
  const [status, setStatus] = useState('')
  const [sheetSettings, setSheetSettings] = useState(defaultSheetSettings)
  const [sheetPhotos, setSheetPhotos] = useState<SheetPhoto[]>([])
  const photoSequence = useRef(0)
  const editablePhotos = useRef(
    new Map<
      number,
      { photo: Blob; processed?: Blob; size: PhotoSize; transform: Transform; pair?: AsaPair }
    >(),
  )
  const rememberCurrentPhoto = () => {
    if (sourceBlob)
      editablePhotos.current.set(documentVersion, {
        photo: sourceBlob,
        processed: processedBlob,
        size,
        transform,
        pair: asaPair,
      })
  }
  const addingPhoto = useRef<{ version: number; edits: string } | undefined>(undefined)
  const beginAdditionalPhoto = () => {
    rememberCurrentPhoto()
    addingPhoto.current = {
      version: documentVersion,
      edits: editKey(size, transform, sheetSettings),
    }
    setStage('add')
    window.scrollTo({ top: 0 })
  }
  const [asaPair, setAsaPair] = useState<AsaPair>()
  const [documentVersion, setDocumentVersion] = useState(0)
  const [savedState, setSavedState] = useState<SavedState>()
  const [saving, setSaving] = useState(false)
  const [pendingEdits, setPendingEdits] = useState(false)
  const dirty =
    !!sourceBlob &&
    (!savedState ||
      savedState.photo !== sourceBlob ||
      savedState.processed !== processedBlob ||
      savedState.edits !== editKey(size, transform, sheetSettings) ||
      !sameAsaPair(savedState.pair, asaPair))
  // Individual drafts do not persist the other photos in a combined sheet.
  const collectionKey = JSON.stringify(
    sheetPhotos.map((photo) => ({
      id: photo.id,
      quantity: photo.id === documentVersion ? sheetSettings.quantity : photo.quantity,
      data: photo.id === documentVersion ? 'current' : photo.data,
    })),
  )
  const unsavedCollection =
    sheetPhotos.some((photo) => photo.id !== documentVersion) &&
    savedState?.collection !== collectionKey
  const allowLeave = () =>
    !(dirty || pendingEdits || unsavedCollection) ||
    window.confirm(
      'You have unsaved changes. Leave this screen? Applied edits stay in memory, but unapplied crop or cleanup edits will be discarded. Save a draft to keep the current photo; download the PDF to keep a combined sheet.',
    )
  const isAddingPhoto = () =>
    stage === 'add' &&
    !pendingEdits &&
    addingPhoto.current?.version === documentVersion &&
    addingPhoto.current.edits === editKey(size, transform, sheetSettings) &&
    sheetPhotos.some((photo) => photo.id === documentVersion)
  const allowReplace = () =>
    isAddingPhoto() ||
    !sourceBlob ||
    !(dirty || pendingEdits) ||
    window.confirm(
      'Replace your photo and discard its unsaved changes? Save a draft first if you want to keep this work.',
    )
  const goHome = () => {
    if (allowLeave()) {
      setStage('add')
      window.scrollTo({ top: 0 })
    }
  }
  useUnsavedChangesWarning(dirty || pendingEdits || unsavedCollection)
  useEffect(() => {
    void listRecoveries()
      .then(setRecoveries)
      .catch(() => {
        setRecoveryStatus(
          'Recovery storage is unavailable. Download your photo or PDF to keep a copy.',
        )
      })
  }, [])
  // Save applied state during normal use; unload-time IndexedDB writes are unreliable.
  useEffect(() => {
    if (!sourceBlob || !image || processing || saving) return
    const timer = window.setTimeout(() => {
      try {
        const current = {
          id: documentVersion,
          data: sheetPhotos.length
            ? renderPhoto(image, image.width, image.height, size, transform).toDataURL('image/png')
            : '',
          quantity: sheetSettings.quantity,
          photo: sourceBlob,
          processed: processedBlob,
          size,
          transform,
          pair: asaPair,
        }
        const photos = sheetPhotos
          .filter((photo) => photo.id !== documentVersion)
          .map((photo) => {
            const editable = editablePhotos.current.get(photo.id)
            if (!editable) throw new Error('Missing editable photo')
            return { ...photo, ...editable }
          })
        const now = Date.now()
        void saveDraft({
          id: recoveryId.current,
          name: 'Recovered work',
          createdAt: now,
          updatedAt: now,
          photo: sourceBlob,
          processed: processedBlob,
          size,
          transform,
          asaPair,
          sheetSettings,
          stage: stage === 'export' ? 'export' : 'edit',
          sheet: sheetPhotos.length
            ? {
                activeId: documentVersion,
                photos: sheetPhotos.some((photo) => photo.id === documentVersion)
                  ? sheetPhotos.map((photo) =>
                      photo.id === documentVersion
                        ? current
                        : photos.find((item) => item.id === photo.id)!,
                    )
                  : [...photos, current],
              }
            : undefined,
        })
          .then(() => setRecoveryStatus('Recovery copy saved on this device.'))
          .catch(() =>
            setRecoveryStatus(
              'Recovery could not be saved. Download your photo or PDF; browser storage may be full.',
            ),
          )
      } catch {
        setRecoveryStatus(
          'Recovery could not be saved. Save a draft or download your work before closing.',
        )
      }
    }, 1200)
    return () => window.clearTimeout(timer)
  }, [
    sourceBlob,
    image,
    processedBlob,
    size,
    transform,
    asaPair,
    sheetSettings,
    sheetPhotos,
    documentVersion,
    stage,
    processing,
    saving,
  ])
  useEffect(() => {
    void getOfflineState()
      .then((state) => setOfflineReady(state.app && state.background && state.face))
      .catch(() => setOfflineReady(false))
    void listDrafts()
      .then((items) => {
        setDrafts(items)
        setDraft(!!items.length)
      })
      .catch(() => setStatus('Saved drafts are unavailable in this browser.'))
  }, [])
  const load = async (blob: Blob) => {
    if (!allowReplace()) return
    const keepSheetSettings = isAddingPhoto()
    if (saving) {
      setStatus('Please wait for the draft to finish saving.')
      return
    }
    const ticket = ++job.current
    setProcessing(false)
    setError('')
    setBgError('')
    try {
      const bitmap = await decodeImage(blob)
      if (ticket !== job.current) {
        bitmap.close()
        return
      }
      if (bitmap.width * bitmap.height > 40_000_000) {
        bitmap.close()
        throw new Error('Choose an image below 40 megapixels.')
      }
      original?.close()
      if (image !== original) image?.close()
      setActiveDraft(undefined)
      setSavedState(undefined)
      setAsaPair(undefined)
      setSheetSettings(
        keepSheetSettings
          ? { ...sheetSettings, quantity: defaultSheetSettings().quantity }
          : defaultSheetSettings(),
      )
      setDocumentVersion(++photoSequence.current)
      setSourceBlob(blob)
      setOriginal(bitmap)
      setImage(bitmap)
      setProcessedBlob(undefined)
      setTransform(initialTransform)
      setStage('edit')
      setShowOriginal(false)
      try {
        const { detectFace } = await import('./services/ai/client')
        const faces = await detectFace(bitmap)
        if (ticket !== job.current) return
        if (faces.length === 1) {
          const face = faces[0]
          setTransform((t) => ({
            ...t,
            x: (0.5 - (face.originX + face.width / 2) / bitmap.width) * 0.35,
            y: (0.38 - (face.originY + face.height / 2) / bitmap.height) * 0.35,
          }))
          setStatus('Face found. Review the suggested crop.')
        } else
          setStatus(
            faces.length
              ? 'Multiple faces found. Position your photo manually.'
              : 'No face found. Position your photo manually.',
          )
      } catch {
        if (ticket === job.current)
          setStatus('Face positioning is unavailable. You can continue manually.')
      }
    } catch (error) {
      if (ticket === job.current)
        setError(error instanceof Error ? error.message : 'Could not open this image.')
    }
  }

  const applyPair = async (blob: Blob) => {
    if (saving || processing)
      throw new Error(
        'Wait for saving or background processing to finish, then apply the pair again.',
      )
    if (
      processedBlob &&
      !window.confirm(
        'Rebuild this ASA image? Cleanup on the combined image will reset. Portrait edits, name tag, border and sheet settings will be kept.',
      )
    )
      throw new Error('Pair not applied. Your current photo is unchanged.')
    const ticket = ++job.current
    const bitmap = await decodeImage(blob)
    if (ticket !== job.current) {
      bitmap.close()
      return
    }
    original?.close()
    if (image !== original) image?.close()
    setSourceBlob(blob)
    setOriginal(bitmap)
    setImage(bitmap)
    setProcessedBlob(undefined)
    setShowOriginal(false)
    setTransform((value) => ({ ...value, x: 0, y: 0, zoom: 1, rotation: 0 }))
    setSize(SIZES.find((item) => item.id === 'asa')!)
    setStatus('ASA pair applied. Save a draft to keep both editable portraits and sheet settings.')
  }
  const choose = usePhotoImport({ input, onLoad: load, onError: setError })
  useClipboardImage({
    dialogOpen: camera || settings,
    busy: saving || processing,
    onImage: choose,
    onBusy: () =>
      setStatus(
        'Please wait for saving or image processing to finish before pasting another photo.',
      ),
  })
  const remove = async () => {
    if (!original || processing) return
    const ticket = ++job.current
    setProcessing(true)
    setBgError('')
    setShowOriginal(false)
    try {
      await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
      const { removeBackground } = await import('./services/ai/client')
      const blob = await removeBackground(original),
        result = await decodeImage(blob)
      if (ticket !== job.current) {
        result.close()
        return
      }
      if (image !== original) image?.close()
      setImage(result)
      setProcessedBlob(blob)
      setStatus('Background removed. Review hair and shoulders; use Edge cleanup if needed.')
    } catch (error) {
      if (ticket === job.current)
        setBgError(
          (error instanceof Error ? error.message : 'Processing failed.') +
            ' Your original is safe. Retry or continue manually.',
        )
    } finally {
      if (ticket === job.current) setProcessing(false)
    }
  }
  const applyCleanup = async (blob: Blob) => {
    const ticket = ++job.current,
      result = await decodeImage(blob)
    if (ticket !== job.current) {
      result.close()
      return
    }
    if (image !== original) image?.close()
    setImage(result)
    setProcessedBlob(blob)
    setShowOriginal(false)
    setStatus('Cleanup applied. Original photo retained.')
  }

  const resume = async (id = 'current') => {
    if (saving) return
    if (unsavedCollection) {
      if (
        !window.confirm(
          'Open this saved draft and replace the current combined sheet? Save a sheet draft first to keep your unsaved photos and quantities.',
        )
      )
        return
    } else if (!allowReplace()) return
    const ticket = ++job.current
    setProcessing(false)
    let restoredOriginal: ImageBitmap | undefined
    let restoredProcessed: ImageBitmap | undefined
    try {
      const d = await getDraft(id)
      if (!d) {
        setDraft(false)
        setStatus('No saved draft was found.')
        return
      }
      restoredOriginal = await decodeImage(d.photo)
      if (d.processed) restoredProcessed = await decodeImage(d.processed)
      if (ticket !== job.current) {
        restoredOriginal.close()
        restoredProcessed?.close()
        return
      }
      // Restoring bypasses import defaults and automatic face positioning.
      setSheetPhotos(
        d.sheet?.photos.map((photo) => ({
          id: photo.id,
          data: photo.data,
          size: photo.size,
          quantity: photo.quantity,
        })) ?? [],
      )
      editablePhotos.current.clear()
      for (const photo of d.sheet?.photos ?? []) editablePhotos.current.set(photo.id, photo)
      addingPhoto.current = undefined
      original?.close()
      if (image !== original) image?.close()
      setSavedState({
        photo: d.photo,
        processed: d.processed,
        edits: editKey(
          d.size,
          { ...initialTransform, ...d.transform },
          d.sheetSettings ?? defaultSheetSettings(),
        ),
        pair: d.asaPair,
        savedAt: d.updatedAt ?? d.createdAt,
        collection: d.sheet
          ? JSON.stringify(
              d.sheet.photos.map((photo) => ({
                id: photo.id,
                quantity: photo.quantity,
                data: photo.id === d.sheet!.activeId ? 'current' : photo.data,
              })),
            )
          : undefined,
      })
      setActiveDraft(d.id)
      if (d.id.startsWith(RECOVERY_PREFIX)) {
        recoveryId.current = d.id
        setRecoveries((items) => items.filter((item) => item.id !== d.id))
        setActiveDraft(undefined)
        setSavedState(undefined)
      }
      setSourceBlob(d.photo)
      setOriginal(restoredOriginal)
      setImage(restoredProcessed ?? restoredOriginal)
      setProcessedBlob(d.processed)
      setSheetSettings(d.sheetSettings ?? defaultSheetSettings())
      setAsaPair(d.asaPair)
      setSize(d.size)
      if (d.sheet) {
        photoSequence.current = Math.max(
          photoSequence.current,
          ...d.sheet.photos.map((photo) => photo.id),
        )
        setDocumentVersion(d.sheet.activeId)
      } else setDocumentVersion(++photoSequence.current)
      setTransform({ ...initialTransform, ...d.transform })
      setShowOriginal(false)
      setBgError('')
      setError('')
      setDraft(true)
      setStage(d.stage === 'export' ? 'export' : 'edit')
      setStatus('Draft restored with your saved photo and adjustments.')
    } catch {
      restoredOriginal?.close()
      restoredProcessed?.close()
      setError(
        'Could not restore the saved draft. Please retry. Your saved draft has not been deleted.',
      )
    }
  }
  const refreshDrafts = async () => {
    const items = await listDrafts()
    setDrafts(items)
    setDraft(!!items.length)
  }
  const editSheetPhoto = async (id: number, quantity: number) => {
    if (id === documentVersion) {
      setStage('edit')
      return
    }
    const photo = editablePhotos.current.get(id)
    if (!photo) {
      setError('This photo cannot be reopened for editing. Your sheet is unchanged.')
      return
    }
    rememberCurrentPhoto()
    const ticket = ++job.current
    let restoredOriginal: ImageBitmap | undefined
    let restoredProcessed: ImageBitmap | undefined
    try {
      restoredOriginal = await decodeImage(photo.photo)
      if (photo.processed) restoredProcessed = await decodeImage(photo.processed)
      if (ticket !== job.current) {
        restoredOriginal.close()
        restoredProcessed?.close()
        return
      }
      original?.close()
      if (image !== original) image?.close()
      setSourceBlob(photo.photo)
      setOriginal(restoredOriginal)
      setImage(restoredProcessed ?? restoredOriginal)
      setProcessedBlob(photo.processed)
      setSize(photo.size)
      setTransform(photo.transform)
      setAsaPair(photo.pair)
      setDocumentVersion(id)
      setSheetSettings((value) => ({ ...value, quantity }))
      setSavedState(undefined)
      setActiveDraft(undefined)
      setShowOriginal(false)
      setError('')
      setBgError('')
      setStage('edit')
      window.scrollTo({ top: 0 })
    } catch {
      restoredOriginal?.close()
      restoredProcessed?.close()
      setError('Could not reopen this photo. Your sheet is unchanged.')
    }
  }
  const deleteSaved = async (id: string) => {
    if (
      !window.confirm(
        'Delete this saved draft? This cannot be undone. Your open photo will stay available.',
      )
    )
      return
    try {
      await deleteDraft(id)
      if (activeDraft === id) {
        setActiveDraft(undefined)
        setSavedState(undefined)
      }
      await refreshDrafts()
      setStatus('Draft deleted.')
    } catch {
      setStatus('Could not delete this draft. Please retry.')
    }
  }
  const discardRecovery = async (id: string) => {
    if (
      !window.confirm('Discard this recovery copy? This cannot be undone. Saved drafts are kept.')
    )
      return
    try {
      await deleteDraft(id)
      setRecoveries((items) => items.filter((copy) => copy.id !== id))
    } catch {
      setRecoveryStatus('Could not discard the recovery copy. Please retry.')
    }
  }
  const clearRecoveries = async () => {
    if (
      !window.confirm(
        `Discard all ${recoveries.length} recovery copies? This cannot be undone. Saved drafts are kept.`,
      )
    )
      return
    try {
      for (const item of recoveries) await deleteDraft(item.id)
      setRecoveries([])
    } catch {
      setRecoveries(await listRecoveries().catch(() => recoveries))
      setRecoveryStatus('Could not discard every recovery copy. Please retry.')
    }
  }
  const save = async (wholeSheet = false) => {
    if (!sourceBlob || !image || saving || processing || pendingEdits) return
    const candidate = drafts.find((item) => item.id === activeDraft)
    const existing = candidate && !!candidate.sheet === wholeSheet ? candidate : undefined
    const name = window.prompt(
      existing ? 'Update this draft name:' : 'Name this new draft:',
      existing?.name ?? (wholeSheet ? 'Photo sheet' : 'ID photo'),
    )
    if (name === null) return
    if (
      !window.confirm(
        existing
          ? 'Update this saved draft with your current edits?'
          : wholeSheet
            ? 'Save every photo, its editable adjustments, quantities and sheet settings on this device?'
            : 'Save this photo and its edits on this device?',
      )
    )
      return
    setSaving(true)
    try {
      const savedAt = Date.now()
      const id = existing?.id ?? crypto.randomUUID()
      const thumbnail = await canvasToBlob(
        renderPhoto(image, image.width, image.height, size, transform, 60),
        'image/jpeg',
      )
      let sheet: StoredDraft['sheet']
      if (wholeSheet) {
        rememberCurrentPhoto()
        const current = {
          id: documentVersion,
          data: renderPhoto(image, image.width, image.height, size, transform).toDataURL(
            'image/png',
          ),
          size,
          quantity: sheetSettings.quantity,
        }
        const photos = sheetPhotos.some((photo) => photo.id === documentVersion)
          ? sheetPhotos.map((photo) => (photo.id === documentVersion ? current : photo))
          : [...sheetPhotos, current]
        sheet = {
          activeId: documentVersion,
          photos: photos.map((photo) => {
            const editable = editablePhotos.current.get(photo.id)
            if (!editable) throw new Error('Missing editable photo')
            return { ...photo, ...editable }
          }),
        }
      }
      await saveDraft({
        sheet,
        id,
        name: name.trim().slice(0, 80) || 'ID photo',
        createdAt: existing?.createdAt ?? Date.now(),
        updatedAt: savedAt,
        thumbnail,
        photo: sourceBlob,
        size,
        transform,
        processed: processedBlob,
        sheetSettings,
        asaPair,
        stage: stage === 'export' ? 'export' : 'edit',
      })
      setActiveDraft(id)
      setSavedState({
        photo: sourceBlob,
        processed: processedBlob,
        edits: editKey(size, transform, sheetSettings),
        pair: asaPair,
        savedAt,
        collection: wholeSheet ? collectionKey : undefined,
      })
      await refreshDrafts().catch(() => undefined)
      setStatus('Draft saved on this device.')
    } catch {
      setStatus('Could not save the draft. Browser storage may be full or unavailable.')
    } finally {
      setSaving(false)
    }
  }

  const next = () => {
    if (
      stage === 'edit' &&
      (!pendingEdits ||
        window.confirm('Discard unapplied crop or cleanup edits and continue to export?'))
    )
      setStage('export')
  }
  const back = () => {
    if (stage === 'export') setStage('edit')
    else goHome()
  }
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to photo workspace
      </a>
      <Background />
      <AppHeader offlineReady={offlineReady} onHome={goHome} onSettings={() => setSettings(true)} />
      <nav className="steps" aria-label="Progress">
        {(['add', 'edit', 'export'] as Stage[]).map((s, i) => (
          <button
            key={s}
            aria-label={`${i + 1} ${s === 'add' ? 'Add photo' : s === 'edit' ? 'Edit photo' : 'Arrange and export'}`}
            aria-current={stage === s ? 'step' : undefined}
            className={
              stage === s ? 'active' : sourceBlob && ['add', 'edit'].includes(s) ? 'done' : ''
            }
            onClick={() => {
              if (s === 'add') goHome()
              else if (
                sourceBlob &&
                (!pendingEdits ||
                  s === stage ||
                  window.confirm('Discard unapplied crop or cleanup edits and change screen?'))
              )
                setStage(s)
            }}
            disabled={s !== 'add' && !sourceBlob}
          >
            <span>{i + 1}</span>
            <strong className="step-label-desktop">
              {s === 'add' ? 'Add photo' : s === 'edit' ? 'Edit photo' : 'Arrange & export'}
            </strong>
            <strong className="step-label-mobile" aria-hidden="true">
              {s === 'add' ? 'Add' : s === 'edit' ? 'Edit' : 'Export'}
            </strong>
          </button>
        ))}
      </nav>
      <main id="main-content" tabIndex={-1}>
        {stage === 'add' && (
          <RecoveryPanel
            recoveries={recoveries}
            onRestore={(id) => void resume(id)}
            onDiscard={discardRecovery}
            onClearAll={clearRecoveries}
          />
        )}
        {recoveryStatus && (
          <p role="status">
            {recoveryStatus} Applied edits only; save drafts for long-term storage.
          </p>
        )}
        {!!sheetPhotos.length && (
          <section className="sheet-session-summary" aria-label="Your sheet">
            <div>
              <strong>Your sheet</strong>
              <span>
                {sheetPhotos.filter((photo) => photo.id !== documentVersion).length + 1} photos ·{' '}
                {sheetPhotos
                  .filter((photo) => photo.id !== documentVersion)
                  .reduce((total, photo) => total + photo.quantity, sheetSettings.quantity)}{' '}
                copies
              </span>
            </div>
            <small>
              Save a sheet draft to keep every photo and its edits on this device. Before closing,
              save your changes.
            </small>
            <button
              className="button secondary"
              disabled={saving || processing || pendingEdits || stage === 'add'}
              onClick={() => void save(true)}
            >
              Save sheet draft
            </button>
          </section>
        )}
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        {sourceBlob && (
          <div className="draft-save-status" role="status" aria-live="polite">
            <span>
              {saving
                ? 'Saving draft…'
                : pendingEdits
                  ? 'Unapplied edits — Apply or cancel to save'
                  : dirty
                    ? 'Unsaved changes'
                    : unsavedCollection
                      ? 'Current photo saved; combined sheet is not saved. Download the PDF before reloading.'
                      : `Saved on this device at ${new Date(savedState!.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
            </span>
            {stage === 'export' && (
              <button
                className="button secondary"
                disabled={saving || processing || pendingEdits}
                onClick={() => void save()}
              >
                <Save />
                Save photo draft
              </button>
            )}
          </div>
        )}
        {stage === 'add' && (
          <section className="start">
            <div className="start-copy">
              <h1>Print-ready ID photos, made simple.</h1>
              <p>Take or upload a photo, choose your size, and prepare a printable sheet.</p>
              <div className="start-actions">
                <button className="button primary large" onClick={() => setCamera(true)}>
                  <Camera />
                  Take photo
                </button>
                <button className="button secondary large" onClick={() => input.current?.click()}>
                  <Upload />
                  Upload photo
                </button>
              </div>
              {draft && (
                <a className="resume" href="#saved-drafts">
                  View saved drafts <ChevronRight />
                </a>
              )}
              <p className="privacy">
                <Lock />
                Photos are processed in your browser and are never uploaded by IDReady.
              </p>
            </div>
            <label
              className="drop-zone"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                void choose(e.dataTransfer.files[0])
              }}
            >
              <ImagePlus />
              <strong>Drop a photo here</strong>
              <span>JPEG, PNG, WebP or HEIC · up to 25 MB</span>
              <input
                ref={input}
                hidden
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
                onChange={(e) => void choose(e.target.files?.[0])}
              />
            </label>
            <div className="guidance">
              <h2>For a better result</h2>
              <ul>
                <li>Face the camera</li>
                <li>Use even lighting</li>
                <li>Keep head and shoulders visible</li>
                <li>Avoid strong shadows</li>
              </ul>
            </div>
            <div id="saved-drafts" style={{ gridColumn: '1 / -1' }}>
              <DraftGallery
                drafts={drafts}
                onResume={(id) => void resume(id)}
                onDelete={(id) => void deleteSaved(id)}
              />
            </div>
          </section>
        )}
        {stage === 'edit' && image && original && (
          <>
            <div className="page-title">
              <div>
                <button className="back-link" onClick={back}>
                  <ChevronLeft />
                  Change photo
                </button>
                <h1>Edit photo</h1>
              </div>
            </div>
            <Editor
              onPendingChange={setPendingEdits}
              pairBuilder={
                size.id === 'asa' && (
                  <PairBuilder
                    key={documentVersion}
                    initialPair={asaPair}
                    onChange={setAsaPair}
                    onUse={applyPair}
                  />
                )
              }
              sizeControl={<CustomSize size={size} sizes={SIZES} onApply={setSize} />}
              image={image}
              original={original}
              size={size}
              transform={transform}
              onChange={setTransform}
              onRemove={remove}
              processing={processing}
              bgError={bgError}
              processed={!!processedBlob}
              showOriginal={showOriginal}
              onShowOriginal={setShowOriginal}
              onApply={applyCleanup}
            />
            <div className="desktop-actions">
              <button
                className="button secondary"
                disabled={saving || processing || pendingEdits}
                onClick={() => void save()}
              >
                <Save />
                Save photo draft
              </button>
              <button className="button primary" onClick={next}>
                Continue to export
                <ChevronRight />
              </button>
            </div>
          </>
        )}
        {stage === 'export' && image && (
          <>
            <div className="page-title">
              <div>
                <button className="back-link" onClick={back}>
                  <ChevronLeft />
                  Back to edit
                </button>
                <h1>Export & print</h1>
              </div>
            </div>
            <ExportPanel
              photos={sheetPhotos}
              onPhotosChange={setSheetPhotos}
              photoId={documentVersion}
              onEditPhoto={editSheetPhoto}
              onAddPhoto={beginAdditionalPhoto}
              settings={sheetSettings}
              onSettingsChange={setSheetSettings}
              image={image}
              size={size}
              transform={transform}
              onTransformChange={setTransform}
            />
          </>
        )}
      </main>
      {stage === 'edit' && (
        <div className="mobile-primary">
          <button
            className="button secondary"
            disabled={saving || processing || pendingEdits}
            onClick={() => void save()}
          >
            <Save />
            Save photo draft
          </button>
          <button className="button primary full" onClick={next}>
            Continue to export
            <ChevronRight />
          </button>
        </div>
      )}
      {status && (
        <div className="app-notice" role="status" aria-live="polite">
          {status}
        </div>
      )}
      {camera && (
        <CameraDialog
          onClose={() => setCamera(false)}
          onUpload={() => {
            setCamera(false)
            input.current?.click()
          }}
          onUse={(b) => {
            setCamera(false)
            void load(b)
          }}
        />
      )}
      {settings && (
        <SettingsDialog
          draftCount={drafts.length}
          onReady={setOfflineReady}
          onClose={() => setSettings(false)}
          onManageDrafts={() => {
            if (allowLeave()) {
              setStage('add')
              setSettings(false)
              window.location.hash = 'saved-drafts'
            }
          }}
        />
      )}
    </>
  )
}
