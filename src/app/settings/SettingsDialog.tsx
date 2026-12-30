import { Settings } from 'lucide-react'
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react'
import { BackupSection } from '@/app/backup/BackupSection'
import { VersionsSection } from '@/app/backup/VersionsSection'
import { isAppleTouchDevice, useInstall } from '@/app/settings/install'
import { closeSettings, openSettings, settingsClosed, useSettings } from '@/app/settings/settingsOpen'
import { useTheme, type ThemeChoice } from '@/app/settings/theme'
import { DeleteAllData } from '@/app/storage/DeleteAllData'
import { APP_VERSION, applyUpdate, useOfflineReady, useUpdateState } from '@/app/update/update'
import { readPersistence } from '@/data/persistence'
import { getStorageState, subscribeStorageState } from '@/data/storageState'
import { AboutYourData } from '@/shared/AboutYourData'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { Skeleton } from '@/shared/ui/skeleton'
import { Toggle } from '@/shared/ui/toggle'
import { ToggleGroup } from '@/shared/ui/toggle-group'

const PROMISE = {
  kept: "Your browser agreed to keep FutureLab's data.",
  notPromised: 'Your browser may delete this data if space runs low or the app goes unused.',
}

type SectionProps = {
  title: string
  /** For a section that Settings can be opened at, which puts focus on its heading. */
  headingRef?: Ref<HTMLHeadingElement>
  children: ReactNode
}

function Section({ title, headingRef, children }: SectionProps) {
  const id = useId()

  return (
    <section aria-labelledby={id} className="flex flex-col items-start gap-2">
      <h3 id={id} ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="text-lg font-semibold">
        {title}
      </h3>
      {children}
    </section>
  )
}

function ThemeSection() {
  const [choice, choose] = useTheme()

  return (
    <Section title="Theme">
      <ToggleGroup<ThemeChoice>
        aria-label="Theme"
        value={[choice]}
        // Pressing the selected segment would clear it, and one is always selected.
        onValueChange={([next]) => next && choose(next)}
      >
        <Toggle value="system">System default</Toggle>
        <Toggle value="light">Light</Toggle>
        <Toggle value="dark">Dark</Toggle>
      </ToggleGroup>
    </Section>
  )
}

function InstallSection() {
  const install = useInstall()
  const offline = useOfflineReady()

  return (
    <Section title="Install">
      {install.kind === 'offered' && (
        <Button variant="outline" className="h-auto min-h-9 py-1 whitespace-normal" onClick={install.install}>
          Install FutureLab
        </Button>
      )}
      {install.kind === 'installed' && <p>Installed</p>}
      {install.kind === 'steps' && (
        <p>
          {isAppleTouchDevice()
            ? 'In Safari on iPhone: Share, then Add to Home Screen. The installed app keeps its own data, separate from the browser tab.'
            : "Use your browser's menu to install."}
        </p>
      )}
      <p>{offline ? 'Ready to use offline.' : 'Offline use is not ready yet.'}</p>
    </Section>
  )
}

function StorageSection({ opening }: { opening: boolean }) {
  const [promise, setPromise] = useState<keyof typeof PROMISE>()

  useEffect(() => {
    void readPersistence().then(setPromise)
  }, [])

  return (
    <Section title="Storage">
      {opening || !promise ? <Skeleton className="h-6 w-full" /> : <p>{PROMISE[promise]}</p>}
      <AboutYourData level="h4" />
    </Section>
  )
}

function VersionSection({ onUpdate }: { onUpdate(): void }) {
  const update = useUpdateState()

  return (
    <Section title="App version">
      <p>{APP_VERSION}</p>
      {update === 'later' && <Button onClick={onUpdate}>Update now</Button>}
    </Section>
  )
}

/** The starter form arrives once storage has been read again, which can be after the dialog has gone. */
function focusStarterForm(): void {
  const focus = () => {
    const first = document.querySelector<HTMLElement>('main form :is(input, select)')
    first?.focus()
    return !!first
  }
  if (focus()) return
  const observer = new MutationObserver(() => focus() && observer.disconnect())
  observer.observe(document.body, { childList: true, subtree: true })
}

/** The Settings button and what it opens. */
export function SettingsDialog() {
  const open = useSettings((state) => state.open)
  const quiet = useSettings((state) => state.quiet)
  const section = useSettings((state) => state.section)
  const versions = useRef<HTMLHeadingElement>(null)
  const [deleting, setDeleting] = useState(false)
  // Set when the dialog closes because the data is gone, which decides where focus goes.
  const [deleted, setDeleted] = useState(false)
  const { status } = useSyncExternalStore(subscribeStorageState, getStorageState)
  // Without storage there is nothing to say about the data, and nothing to install for.
  const usable = status !== 'unavailable'
  // Data that cannot be opened is copied from the screen that says so, and in the other states there is none to read.
  const backup = status === 'opening' || status === 'ready' || status === 'updatedElsewhere'

  function update() {
    // Closed first, because what the update has to say appears in the bar behind this dialog.
    closeSettings()
    void applyUpdate()
  }

  function onOpenChange(next: boolean) {
    // A deletion that has started cannot be taken back, so the dialog stays to show how it goes.
    if (!next && deleting) return
    if (!next) return closeSettings()
    setDeleted(false)
    openSettings()
  }

  function closeAfterDeletion() {
    setDeleted(true)
    closeSettings()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(next) => {
        if (next) return void (section === 'versions' && versions.current?.parentElement?.scrollIntoView())
        if (deleted) focusStarterForm()
        settingsClosed()
      }}
    >
      <DialogTrigger data-settings-trigger render={<Button variant="outline" />}>
        <Settings aria-hidden="true" />
        Settings
      </DialogTrigger>
      <DialogContent
        showCloseButton={!deleting}
        initialFocus={section === 'versions' ? versions : undefined}
        finalFocus={!deleted && !quiet}
      >
        <DialogTitle>Settings</DialogTitle>
        <ThemeSection />
        {usable && <InstallSection />}
        {backup && (
          <Section title="Backup">
            <BackupSection />
          </Section>
        )}
        {backup && (
          <Section title="Earlier versions" headingRef={versions}>
            <VersionsSection />
          </Section>
        )}
        {usable && <StorageSection opening={status === 'opening'} />}
        <VersionSection onUpdate={update} />
        {usable && (
          <Section title="Delete data">
            <DeleteAllData onPending={setDeleting} onDeleted={closeAfterDeletion} />
          </Section>
        )}
      </DialogContent>
    </Dialog>
  )
}
