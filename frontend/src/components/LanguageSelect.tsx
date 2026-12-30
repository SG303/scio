import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { t } from '@/lib/i18n'
import { LANGUAGE_MAX_LENGTH, LANGUAGE_PRESETS } from '@/lib/constants'

const AUTO = '__auto'
const OTHER = '__other'

type LanguageSelectProps = {
  id: string
  /** "" = language of the material */
  value: string
  onChange: (value: string) => void
  hint?: string
}

/** The stored name is English (it goes into the prompt); shown in the language of the device. */
export const languageLabel = (language: string): string =>
  language === '' ? t.create.languageAuto : (t.languages[language as keyof typeof t.languages] ?? language)

/** Language of generated questions/cards: a few presets, "Other…" for any language. */
export function LanguageSelect({ id, value, onChange, hint }: LanguageSelectProps) {
  const isPreset = (LANGUAGE_PRESETS as readonly string[]).includes(value)
  const [otherPicked, setOtherPicked] = useState(false)
  const isOther = otherPicked || (value !== '' && !isPreset)
  const selectValue = isOther ? OTHER : value === '' ? AUTO : value

  const handleSelect = (next: string) => {
    setOtherPicked(next === OTHER)
    if (next === OTHER) onChange(isPreset ? '' : value)
    else onChange(next === AUTO ? '' : next)
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{t.create.language}</Label>
      <Select value={selectValue} onValueChange={handleSelect}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={AUTO}>{t.create.languageAuto}</SelectItem>
          {LANGUAGE_PRESETS.map((language) => (
            <SelectItem key={language} value={language}>
              {languageLabel(language)}
            </SelectItem>
          ))}
          <SelectItem value={OTHER}>{t.create.languageOther}</SelectItem>
        </SelectContent>
      </Select>
      {isOther && (
        <Input
          aria-label={t.create.languageOtherLabel}
          value={value}
          maxLength={LANGUAGE_MAX_LENGTH}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t.create.languageOtherPlaceholder}
        />
      )}
      {hint && <p className="text-[13px] text-muted-foreground">{hint}</p>}
    </div>
  )
}
