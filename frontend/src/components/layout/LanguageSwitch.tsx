import { Choices } from '@/components/Choices'
import { LANGUAGES, setLanguage, t, useLanguage } from '@/lib/i18n'

/** Language of this device. */
export function LanguageSwitch() {
  return <Choices label={t.look.language} options={LANGUAGES} value={useLanguage()} onChange={setLanguage} />
}
