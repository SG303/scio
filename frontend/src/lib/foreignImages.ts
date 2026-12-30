/**
 * Pictures in lecture notes that lie on other websites. The browser does not
 * load them (Content Security Policy), so that opening a note tells nobody.
 */
export function foreignImages(markdown: string, origin: string): string[] {
  const found = new Set<string>()
  // ![text](address "title") and ![text](<address>)
  for (const [, address] of markdown.matchAll(/!\[[^\]]*\]\(\s*<?(https?:\/\/[^\s>)]+)/gi)) {
    if (URL.canParse(address) && new URL(address).origin !== origin) found.add(address)
  }
  return [...found]
}
