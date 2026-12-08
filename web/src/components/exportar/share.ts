/** Share / copy / download of the exported Markdown (docs/UI_SPEC.md, section 5). */

export type ShareResult = 'file' | 'text' | 'cancelled' | 'unsupported'

/**
 * Shares the `.md` as a file when the browser can (`canShare({ files })`), otherwise as
 * text. A dismissed share sheet (`AbortError`) is not an error.
 */
export async function shareMarkdown(
  markdown: string,
  filename: string,
  nav: Navigator = navigator,
): Promise<ShareResult> {
  if (typeof nav.share !== 'function') return 'unsupported'
  const file = new File([markdown], filename, { type: 'text/markdown' })
  const withFile = typeof nav.canShare === 'function' && nav.canShare({ files: [file] })
  try {
    if (withFile) {
      await nav.share({ files: [file], title: filename })
      return 'file'
    }
    await nav.share({ text: markdown, title: filename })
    return 'text'
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
    throw error
  }
}

export async function copyMarkdown(markdown: string, nav: Navigator = navigator): Promise<void> {
  await nav.clipboard.writeText(markdown)
}

export function downloadMarkdown(markdown: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
