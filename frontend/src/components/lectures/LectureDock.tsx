import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, GitCompare, Maximize2, Minimize2, MoreHorizontal, NotebookPen, Sparkles, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { t } from '@/lib/i18n'
import { QueryState } from '@/components/QueryState'
import { GenerationStatus } from '@/components/GenerationStatus'
import { FinishLectureDialog } from './FinishLectureDialog'
import { LectureCompare } from './LectureCompare'
import { toast } from '@/components/Toaster'
import { isSignedOut, lecturesApi, modelsApi, settingsApi, subjectsApi } from '@/services/api'
import { SignedOutBar } from '@/components/auth/SignedOutBar'
import { queryKeys } from '@/lib/constants'
import { foreignImages } from '@/lib/foreignImages'
import { gate, useGate } from '@/lib/session'
import type { Lecture } from '@/types'
import {
  clearDraft,
  readDraft,
  useLectureEditor,
  writeDraft,
  type LectureDraft,
  type OpenLecture,
} from '@/lib/lectureEditor'
import { cn } from '@/lib/utils'

const MarkdownEditor = lazy(() => import('./MarkdownEditor'))

const AUTOSAVE_DELAY_MS = 1200
const RETRY_DELAY_MS = 10_000

type Mode = 'edit' | 'formatting' | 'compare'

type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'offline' | 'signed-out'

/** The open lecture: full-screen editor, or a bar at the bottom when minimized. */
export function LectureDock() {
  const { open } = useLectureEditor()
  if (!open) return null
  // key: a different lecture gets a fresh editor and save state
  return <LectureSession key={open.id} lecture={open} minimized={open.minimized} />
}

function LectureSession({ lecture, minimized }: { lecture: OpenLecture; minimized: boolean }) {
  const { closeLecture } = useLectureEditor()
  const { data, error, refetch } = useQuery({
    queryKey: queryKeys.lecture(lecture.id),
    queryFn: () => lecturesApi.get(lecture.id),
  })

  if (data) return <EditorSession lecture={lecture} server={data} minimized={minimized} />

  return (
    <div role="dialog" aria-label={t.notes.editor} className="fixed inset-0 z-50 flex flex-col bg-background">
      <header className="mx-auto flex h-14 w-full max-w-[50rem] shrink-0 items-center gap-1 px-2 nav:px-5">
        <CloseButton onClick={() => void closeLecture()} />
        <p className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">{lecture.subjectTitle}</p>
      </header>
      <div className="mx-auto w-full max-w-[50rem] px-5 nav:px-8">
        {error ? <QueryState error={error} onRetry={() => refetch()} /> : <QueryState loading />}
      </div>
    </div>
  )
}

function EditorSession({
  lecture,
  server,
  minimized,
}: {
  lecture: OpenLecture
  server: Lecture
  minimized: boolean
}) {
  const { setMinimized, closeLecture, registerFlush } = useLectureEditor()
  const queryClient = useQueryClient()

  // Unsaved local edits (e.g. from a lost connection) win over the server copy
  const [start] = useState(() => {
    const serverCopy = { title: server.title, content: server.content }
    const draft = readDraft(server.id)
    const restored = !!draft && (draft.title !== server.title || draft.content !== server.content)
    return { serverCopy, draft: restored ? draft! : serverCopy, restored }
  })
  const [title, setTitle] = useState(start.draft.title)
  const [status, setStatus] = useState<SaveStatus>(start.restored ? 'unsaved' : 'saved')
  const [mode, setMode] = useState<Mode>('edit')
  const [finishOpen, setFinishOpen] = useState(false)
  // The editor is remounted with this text after formatting or restoring
  const [editorContent, setEditorContent] = useState(start.draft.content)
  const [editorKey, setEditorKey] = useState(0)
  const [original, setOriginal] = useState(server.original_content)
  // One string: typing changes nothing here most of the time
  const [foreignText, setForeignText] = useState(() => foreignImages(start.draft.content, location.origin).join('\n'))
  const foreign = foreignText ? foreignText.split('\n') : []

  const { data: subject } = useQuery({
    queryKey: queryKeys.subject(lecture.subjectId),
    queryFn: () => subjectsApi.get(lecture.subjectId),
  })

  // Current editor state and the state last confirmed by the server
  const latest = useRef<LectureDraft>(start.draft)
  const saved = useRef<LectureDraft>(start.serverCopy)
  const timer = useRef<number>(undefined)
  const inflight = useRef<Promise<boolean> | null>(null)
  const editorFlush = useRef<(() => void) | null>(null)
  // Takes over what was typed last; needed before `latest` is read
  const pullEditor = () => editorFlush.current?.()

  const saveMutation = useMutation({
    mutationFn: (draft: LectureDraft) =>
      lecturesApi.update(
        lecture.id,
        {
          content: draft.content,
          // an emptied title field keeps the stored title
          ...(draft.title.trim() ? { title: draft.title } : {}),
        },
        { autosave: true },
      ),
  })

  const isDirty = () =>
    latest.current.title !== saved.current.title || latest.current.content !== saved.current.content

  const schedule = (delay: number) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void saveRef.current(), delay)
  }

  const save = async (): Promise<boolean> => {
    while (inflight.current) await inflight.current
    pullEditor()
    window.clearTimeout(timer.current)
    if (!isDirty()) return true
    const snapshot = { ...latest.current }
    setStatus('saving')
    const run = saveMutation.mutateAsync(snapshot).then(
      (result) => {
        saved.current = snapshot
        queryClient.setQueryData(queryKeys.lecture(lecture.id), result)
        queryClient.invalidateQueries({ queryKey: queryKeys.lectures(lecture.subjectId) })
        if (isDirty()) {
          setStatus('unsaved')
          schedule(AUTOSAVE_DELAY_MS)
        } else {
          clearDraft(lecture.id)
          setStatus('saved')
        }
        return true
      },
      (err) => {
        // the draft stays in localStorage; retry quietly in the background
        setStatus(isSignedOut(err) ? 'signed-out' : 'offline')
        schedule(RETRY_DELAY_MS)
        return false
      }
    )
    inflight.current = run
    try {
      return await run
    } finally {
      inflight.current = null
    }
  }
  // Before the editor closes: typing goes on while a save is running
  const saveAll = async (): Promise<boolean> => {
    let ok: boolean
    do {
      ok = await save()
      pullEditor()
    } while (ok && isDirty())
    return ok
  }
  const saveRef = useRef(save)
  const saveAllRef = useRef(saveAll)
  useEffect(() => {
    saveRef.current = save
    saveAllRef.current = saveAll
  })

  const update = (changes: Partial<LectureDraft>) => {
    latest.current = { ...latest.current, ...changes }
    if (changes.content !== undefined) setForeignText(foreignImages(changes.content, location.origin).join('\n'))
    writeDraft(lecture.id, latest.current)
    setStatus('unsaved')
    schedule(AUTOSAVE_DELAY_MS)
  }

  // Close/switch flushes through the provider; a restored draft syncs at once
  useEffect(() => {
    const pending = timer
    registerFlush(() => saveAllRef.current())
    if (start.restored) pending.current = window.setTimeout(() => void saveRef.current(), 0)
    return () => {
      registerFlush(null)
      window.clearTimeout(pending.current)
    }
  }, [registerFlush, start.restored])

  // Signed in again: save at once instead of at the next retry
  const { resumed } = useGate()
  useEffect(() => {
    if (resumed > 0) void saveRef.current()
  }, [resumed])

  // Warn before leaving the page with changes not yet on the server
  useEffect(() => {
    if (status === 'saved') return
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [status])

  // Leaving the page: keep the last words as a draft on this device
  useEffect(() => {
    const onPageHide = () => editorFlush.current?.()
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
  }, [])

  // Full-screen editor: the page behind must not scroll
  useEffect(() => {
    if (minimized) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [minimized])

  // The server changed the notes (formatting/restore): adopt its copy
  const applyServer = (result: Lecture) => {
    const copy = { title: result.title, content: result.content }
    saved.current = copy
    latest.current = copy
    clearDraft(lecture.id)
    setStatus('saved')
    setTitle(result.title)
    setEditorContent(result.content)
    setEditorKey((key) => key + 1)
    setOriginal(result.original_content)
    queryClient.setQueryData(queryKeys.lecture(lecture.id), result)
    queryClient.invalidateQueries({ queryKey: queryKeys.lectures(lecture.subjectId) })
  }

  const formatMutation = useMutation({
    mutationFn: (modelId?: number) => lecturesApi.format(lecture.id, modelId),
    onSuccess: (result) => {
      applyServer(result)
      setMode('compare')
    },
    onError: (err) => {
      setMode('edit')
      toast.error(err instanceof Error ? err.message : t.notes.finishFailed)
    },
  })

  const restoreMutation = useMutation({
    mutationFn: (text: string) => lecturesApi.update(lecture.id, { content: text }),
    onSuccess: (result) => {
      applyServer(result)
      setMode('edit')
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t.notes.restoreFailed)
    },
  })

  const startFormatting = async (modelId?: number) => {
    setFinishOpen(false)
    pullEditor()
    setEditorContent(latest.current.content)
    setMode('formatting')
    // The AI must see exactly what is on the server
    if (!(await save())) {
      setMode('edit')
      if (gate.getState().expired) gate.ask()
      else toast.error(t.notes.notSavedYet)
      return
    }
    formatMutation.mutate(modelId)
  }

  // Subject model first, then the global default (Settings). Only without
  // either does the user have to pick a model.
  const { data: appSettings } = useQuery({ queryKey: queryKeys.settings, queryFn: settingsApi.get })
  const defaultModelId = subject?.ai_model_id ?? appSettings?.default_ai_model_id ?? null
  const { data: models = [] } = useQuery({
    queryKey: queryKeys.modelsAll,
    queryFn: () => modelsApi.list(true),
  })
  const defaultModelName = models.find((m) => m.id === defaultModelId)?.name
  const finishTitle = defaultModelName ? t.notes.finishWith(defaultModelName) : undefined
  const onFinishClick = () => {
    if (defaultModelId === null) setFinishOpen(true)
    else void startFormatting()
  }

  const openCompare = () => {
    pullEditor()
    setEditorContent(latest.current.content)
    setMode('compare')
  }

  const uploadImage = async (file: File) => {
    try {
      return await lecturesApi.uploadImage(lecture.id, file)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.notes.imageFailed)
      throw err
    }
  }

  // Ctrl/Cmd+S saves right away instead of opening the browser's save dialog
  const onKeyDown = (event: React.KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      void save()
    }
  }

  const displayTitle = title.trim() || server.title

  return (
    <>
      <div
        role="dialog"
        aria-label={t.notes.editorOf(displayTitle)}
        onKeyDown={onKeyDown}
        className={cn('fixed inset-0 z-50 flex flex-col bg-background', minimized && 'hidden')}
      >
        <header className="mx-auto flex h-14 w-full max-w-[50rem] shrink-0 items-center gap-1 px-2 nav:px-5">
          <CloseButton onClick={() => void closeLecture()} />
          <p className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
            {lecture.subjectTitle && `${lecture.subjectTitle}, `}
            <SaveStatusText status={status} />
          </p>
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0 text-muted-foreground hover:text-foreground"
            onClick={() => setMinimized(true)}
            aria-label={t.notes.minimize}
            title={t.notes.minimize}
          >
            <Minimize2 className="h-5 w-5" strokeWidth={1.75} />
          </Button>
          {mode === 'edit' && original !== null && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                  aria-label={t.notes.more}
                >
                  <MoreHorizontal className="h-5 w-5" strokeWidth={1.75} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="z-[60]">
                <DropdownMenuItem onClick={openCompare}>
                  <GitCompare className="mr-2 h-4 w-4" />
                  {t.notes.compare}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </header>
        <SignedOutBar />

        <div className="flex-1 overflow-y-auto">
          {mode === 'compare' && original !== null ? (
            <LectureCompare
              original={original}
              formatted={editorContent}
              onKeep={() => setMode('edit')}
              onRestore={() => restoreMutation.mutate(original)}
              restoring={restoreMutation.isPending}
            />
          ) : mode === 'formatting' ? (
            <div className="mx-auto max-w-[50rem] px-5 py-6 nav:px-8">
              <GenerationStatus progress={null} />
            </div>
          ) : (
            <div className="mx-auto max-w-[50rem]">
              <input
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value)
                  update({ title: e.target.value })
                }}
                onBlur={() => {
                  if (!title.trim()) {
                    setTitle(saved.current.title)
                    update({ title: saved.current.title })
                  }
                }}
                aria-label={t.notes.name}
                placeholder={t.notes.name}
                className="mx-5 mt-3 block w-[calc(100%-2.5rem)] truncate rounded-sm bg-transparent text-[1.75rem] font-semibold leading-tight tracking-[-0.045em] outline-hidden focus-visible:ring-2 focus-visible:ring-ring nav:mx-8 nav:mt-6 nav:w-[calc(100%-4rem)]"
              />
              {foreign.length > 0 && <ForeignImages addresses={foreign} />}
              <Suspense fallback={<QueryState loading />}>
                <MarkdownEditor
                  key={editorKey}
                  defaultValue={editorContent}
                  onChange={(content) => update({ content })}
                  onUploadImage={uploadImage}
                  flushRef={editorFlush}
                />
              </Suspense>
            </div>
          )}
        </div>
        {mode === 'edit' && (
          <footer className="mx-auto w-full max-w-[50rem] shrink-0 px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-3 nav:px-8">
            <Button variant="outline" onClick={onFinishClick} title={finishTitle}>
              <Sparkles className="mr-2 h-4 w-4" />
              {t.notes.finish}
            </Button>
          </footer>
        )}
      </div>

      <FinishLectureDialog
        open={finishOpen}
        onOpenChange={setFinishOpen}
        defaultModelId={defaultModelId}
        onConfirm={(modelId) => void startFormatting(modelId)}
      />

      {minimized && (
        <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-4 z-50 flex max-w-[calc(100vw-2rem)] items-center gap-1 rounded-lg border bg-popover p-1 shadow-md nav:bottom-4">
          <button
            type="button"
            onClick={() => setMinimized(false)}
            className="flex min-w-0 items-center gap-2.5 rounded-md py-1.5 pl-2.5 pr-2 text-left transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t.notes.open(displayTitle)}
          >
            <NotebookPen className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              <span className="block max-w-[14rem] truncate font-medium">{displayTitle}</span>
              <span className="block text-[13px] text-muted-foreground">
                <SaveStatusText status={status} />
              </span>
            </span>
          </button>
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => setMinimized(false)}
            aria-label={t.notes.expand}
            title={t.notes.expand}
          >
            <Maximize2 className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => void closeLecture()}
            aria-label={t.notes.close}
            title={t.notes.close}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}
    </>
  )
}

function ForeignImages({ addresses }: { addresses: string[] }) {
  return (
    <div className="mx-5 mt-5 text-[13px] text-muted-foreground nav:mx-8">
      <p>{t.notes.foreign}</p>
      <ul className="mt-1">
        {addresses.map((address) => (
          <li key={address} className="truncate">
            <a href={address} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
              {address}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

const statusText = (status: SaveStatus): string =>
  status === 'signed-out' ? t.notes.signedOut : t.notes[status]

function SaveStatusText({ status }: { status: SaveStatus }) {
  const waits = status === 'offline' || status === 'signed-out'
  return (
    <span role="status" className={cn(waits && 'text-warning')}>
      {statusText(status)}
    </span>
  )
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="shrink-0 text-muted-foreground hover:text-foreground"
      onClick={onClick}
      aria-label={t.notes.close}
      title={t.notes.close}
    >
      <ArrowLeft className="h-5 w-5" strokeWidth={1.75} />
    </Button>
  )
}
