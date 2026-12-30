import { Choices } from '@/components/Choices'
import { t } from '@/lib/i18n'
import { useTheme, type ThemeChoice } from '@/lib/theme'

export const themeLabel = (choice: ThemeChoice) => (choice === 'system' ? t.look.likeDevice : t.look[choice])

/** Appearance of this device: like the system, always light or always dark. */
export function ThemeSwitch() {
  const { choice, setChoice } = useTheme()
  return (
    <Choices
      label={t.look.title}
      options={(['system', 'light', 'dark'] as const).map((value) => ({ value, label: t.look[value] }))}
      value={choice}
      onChange={setChoice}
    />
  )
}
