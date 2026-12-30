/**
 * German texts for the error codes of the server (backend/app/errors.py and
 * services/auth.py). English shows the message of the server itself. A test
 * compares this list with the codes in the backend.
 */
type Params = Record<string, unknown>
type ErrorText = string | ((params: Params, message: string) => string)

/** What an AI provider or the system answered, without the English lead-in. */
const reason = (message: string) => message.replace(/^[^:]{0,60}: /, '')

const LOGIN_AGAIN = 'Bitte beginne die Anmeldung nochmals.'

export const errorsDe: Record<string, ErrorText> = {
  // Signing in
  account_exists: 'Es gibt schon ein Konto. Melde dich damit an.',
  invalid_code: 'Der Einmal-Code stimmt nicht.',
  invalid_credentials: 'Benutzername oder Passwort stimmt nicht.',
  invalid_password: ({ min, max }) =>
    min
      ? `Das Passwort braucht mindestens ${min} Zeichen.`
      : `Das Passwort darf höchstens ${max} Zeichen haben.`,
  invalid_username:
    'Der Benutzername braucht 2 bis 32 Zeichen: Buchstaben a bis z, Ziffern, Punkt, Bindestrich oder Unterstrich.',
  not_signed_in: 'Du bist nicht angemeldet.',
  too_many_attempts: ({ seconds }) => `Zu viele falsche Versuche. Versuch es in ${seconds} Sekunden wieder.`,
  wrong_password: 'Das aktuelle Passwort stimmt nicht.',
  // API keys
  invalid_key: 'Der API-Schlüssel ist falsch oder widerrufen.',
  key_not_found: 'Diesen Schlüssel gibt es nicht mehr.',
  session_required: 'Das geht nicht mit einem API-Schlüssel.',
  too_many_keys: 'Es gibt schon 30 Schlüssel. Widerrufe zuerst einen.',
  // Gone, for example deleted on another device
  card_not_found: 'Diese Karte gibt es nicht mehr.',
  deck_not_found: 'Diesen Stapel gibt es nicht mehr.',
  document_not_found: 'Dieses Dokument gibt es nicht mehr.',
  image_not_found: 'Dieses Bild gibt es nicht mehr.',
  lecture_not_found: 'Diese Notiz gibt es nicht mehr.',
  model_not_found: 'Dieses KI-Modell gibt es nicht mehr.',
  progress_unknown: 'Diese Erstellung läuft nicht mehr.',
  question_not_found: 'Diese Frage gibt es nicht mehr.',
  session_not_found: 'Diese Lernsitzung gibt es nicht mehr.',
  subject_not_found: 'Dieses Fach gibt es nicht mehr.',
  template_not_found: 'Diese Vorlage gibt es nicht mehr.',
  test_not_found: 'Diesen Test gibt es nicht mehr.',
  // Not possible now
  card_not_in_session: 'Diese Karte gehört nicht zu dieser Lernsitzung.',
  generation_cancelled: 'Das Erstellen wurde abgebrochen.',
  generation_over: 'Das Erstellen ist schon beendet.',
  invalid_decks: 'Wähle mindestens zwei Stapel.',
  model_disabled: 'Dieses KI-Modell ist ausgeschaltet.',
  model_exists: 'Dieses Modell gibt es schon.',
  model_in_use: ({ config, deck, subject, default: standard }) => {
    const uses = [
      config && `${config} ${config === 1 ? 'Test' : 'Tests'}`,
      deck && `${deck} ${deck === 1 ? 'Stapel' : 'Stapeln'}`,
      subject && `${subject} ${subject === 1 ? 'Fach' : 'Fächern'}`,
      standard && 'den Einstellungen als Standard',
    ].filter(Boolean)
    return `Das Modell wird noch verwendet, in ${uses.join(', ')}. Wähle dort zuerst ein anderes.`
  },
  model_missing: 'Es ist kein KI-Modell gewählt. Wähle eines oder lege in den Einstellungen einen Standard fest.',
  model_unavailable: 'Dieses KI-Modell ist nicht verfügbar.',
  nothing_to_convert: ({ skipped }) =>
    skipped ? 'Zu diesen Fragen gibt es in diesem Stapel schon Karten.' : 'Es gibt keine Fragen für neue Karten.',
  review_id_used: 'Diese Bewertung gehört schon zu einer anderen Karte.',
  session_completed: 'Diese Lernsitzung ist schon beendet.',
  subject_has_lectures: ({ count }) =>
    `In diesem Fach ${count === 1 ? 'gibt es noch 1 Notiz' : `gibt es noch ${count} Notizen`}. Lösche sie zuerst.`,
  template_no_test: 'Eine Vorlage ist selbst kein Test. Benutze sie beim Erstellen eines Tests.',
  template_without_subject: 'Eine Vorlage kann keinem Fach zugeordnet werden.',
  test_not_completed: 'Das geht erst, wenn der Test abgegeben ist.',
  test_not_running: 'Dieser Test läuft nicht.',
  test_started: 'Dieser Test läuft schon.',
  test_submitted: 'Dieser Test ist schon abgegeben.',
  // Files
  csv_columns: 'Die CSV-Datei braucht die Spalten front, back und state.',
  csv_encoding: 'Die CSV-Datei muss in UTF-8 gespeichert sein.',
  document_unreadable: ({ reason: why }) => `Das Dokument konnte nicht gelesen werden: ${why}`,
  file_too_large: ({ max_mb }) => `Die Datei ist zu gross. Möglich sind höchstens ${max_mb} MB.`,
  file_type: ({ types }) => `Diese Art von Datei geht nicht. Möglich sind ${types}.`,
  image_type: 'Diese Art von Bild geht nicht. Möglich sind PNG, JPEG, GIF und WebP.',
  // Chapters
  chapter_empty: ({ title }) => `«${title}» enthält keinen Text. Eingescannte Seiten kann Scio nicht lesen.`,
  chapter_range: ({ title, max }) => `«${title}» liegt ausserhalb des Dokuments (1 bis ${max}).`,
  chapters_failed: 'Die Kapitel konnten nicht gefunden werden. Versuch es nochmals.',
  chapters_pdf_only: 'Mit KI lassen sich nur in PDF-Dateien Kapitel finden.',
  document_already_split: 'Dieses Dokument ist schon in Kapitel aufgeteilt.',
  document_is_chapter: 'Dieses Dokument ist selbst ein Kapitel.',
  no_chapters_found: 'Die KI hat in diesem Dokument keine Kapitel gefunden.',
  // Notes
  format_failed: 'Das hat nicht geklappt. Deine Notiz ist unverändert. Versuch es nochmals.',
  format_images_changed:
    'Die KI hat Bilder in deiner Notiz verändert oder weggelassen, darum wurde das Ergebnis verworfen. Deine Notiz ist unverändert. Versuch es nochmals oder nimm ein anderes Modell.',
  notes_changed: 'Deine Notiz hat sich inzwischen geändert. Die neuere Fassung bleibt, das Ergebnis der KI wurde verworfen.',
  notes_empty: 'Schreib zuerst etwas in die Notiz.',
  // AI
  ai_unreachable:
    'Das KI-Modell ist nicht erreichbar. Prüfe die Verbindung und das Prüfmodell in den Einstellungen und versuch es nochmals.',
  ai_unreadable: 'Die KI hat unbrauchbar geantwortet. Versuch es nochmals oder nimm ein anderes Modell.',
  backup_failed: ({ reason: why }) => `Die Sicherung ist fehlgeschlagen: ${why}`,
  generation_failed: ({ reason: why }) =>
    why ? `Das Erstellen hat nicht geklappt: ${why}` : 'Das Erstellen hat nicht geklappt. Versuch es nochmals.',
  verification_failed: 'Die Frage konnte nicht geprüft werden. Versuch es nochmals.',
  // OpenRouter
  openrouter_credit: 'Dein Guthaben bei OpenRouter ist aufgebraucht. Lade es auf oder nimm ein anderes Modell.',
  openrouter_error: (_, message) => `OpenRouter meldet einen Fehler: ${reason(message)}`,
  openrouter_key_rejected: 'OpenRouter lehnt diesen Schlüssel ab. Prüfe ihn und versuch es nochmals.',
  openrouter_no_key: 'Es ist kein Schlüssel für OpenRouter gespeichert. Trag ihn unter Einstellungen, KI-Zugänge ein.',
  openrouter_unreachable: 'OpenRouter ist nicht erreichbar, der Schlüssel konnte nicht geprüft werden. Versuch es nochmals.',
  provider_failed: ({ reason: why }) => `Das hat nicht geklappt: ${why}`,
  // Claude
  claude_error: (_, message) => `Claude meldet einen Fehler: ${reason(message)}`,
  claude_install_failed: (_, message) => `Claude Code konnte nicht installiert werden: ${reason(message)}`,
  claude_install_manual:
    'Automatisch installieren geht nur im Docker-Image. Installiere Claude Code auf diesem Rechner und starte Scio neu.',
  claude_install_timeout: 'Das Installieren hat zu lange gedauert. Versuch es nochmals.',
  claude_login_failed: (_, message) => `Die Anmeldung bei Claude hat nicht geklappt: ${reason(message)}`,
  claude_no_usage: 'Claude hat keine Angaben zum Verbrauch geschickt.',
  claude_not_connected: 'Das Claude-Abo ist nicht verbunden. Verbinde es unter Einstellungen, KI-Zugänge.',
  claude_not_installed: 'Claude Code ist noch nicht installiert.',
  claude_timeout: 'Claude hat nicht rechtzeitig geantwortet. Versuch es nochmals.',
  login_not_running: `Es läuft keine Anmeldung. ${LOGIN_AGAIN}`,
  logout_failed: (_, message) => `Das Abmelden hat nicht geklappt: ${reason(message)}`,
  // ChatGPT
  chatgpt_error: (_, message) => `ChatGPT meldet einen Fehler: ${reason(message)}`,
  chatgpt_expired: 'Die Anmeldung bei ChatGPT ist abgelaufen. Melde dich unter Einstellungen, KI-Zugänge wieder an.',
  chatgpt_limit: 'Das Limit deines ChatGPT-Abos ist erreicht. Den Verbrauch siehst du in ChatGPT unter Einstellungen.',
  chatgpt_login_failed: `Die Anmeldung bei OpenAI hat nicht geklappt. ${LOGIN_AGAIN}`,
  chatgpt_login_refused: `OpenAI hat die Anmeldung nicht erlaubt. ${LOGIN_AGAIN}`,
  chatgpt_logout_unconfirmed:
    'In Scio bist du abgemeldet, OpenAI konnte es aber nicht bestätigen. Trenne Scio zur Sicherheit in ChatGPT unter Einstellungen, verbundene Apps.',
  chatgpt_no_plan_usage: `Scio darf dein ChatGPT-Abo noch nicht benutzen. ${LOGIN_AGAIN} Erlaube es dann auf der Seite von OpenAI.`,
  chatgpt_not_connected: 'Das ChatGPT-Abo ist nicht verbunden. Verbinde es unter Einstellungen, KI-Zugänge.',
  chatgpt_not_eligible: 'Dein ChatGPT-Abo lässt sich nicht in anderen Apps benutzen.',
  chatgpt_renew_failed: 'Die Anmeldung bei ChatGPT konnte nicht erneuert werden. Versuch es später nochmals.',
  chatgpt_timeout: 'ChatGPT hat nicht rechtzeitig geantwortet. Versuch es nochmals.',
  chatgpt_unreachable: 'ChatGPT ist nicht erreichbar. Versuch es nochmals.',
  chatgpt_wrong_address:
    'Diese Adresse gehört nicht zur laufenden Anmeldung. Kopiere nach dem Anmelden die ganze Adresse aus dem Browser oder beginne nochmals.',
}
