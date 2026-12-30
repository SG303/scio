import { Component, ErrorInfo, ReactNode } from 'react'
import { t } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import { textButtonClass } from '@/components/List'

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  }

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo)
  }

  private handleReload = () => {
    window.location.reload()
  }

  private handleGoHome = () => {
    window.location.href = '/'
  }

  public render() {
    if (this.state.hasError) {
      return (
        <main className="mx-auto max-w-lg px-5 py-16">
          <h1 className="text-[1.75rem] font-semibold">{t.page.crashed}</h1>
          <p className="mt-2 text-muted-foreground">{t.page.crashedText}</p>
          {this.state.error && (
            <p className="mt-5 max-h-32 overflow-auto text-[13px] text-muted-foreground">
              {this.state.error.message}
            </p>
          )}
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2">
            <Button onClick={this.handleReload}>{t.page.reload}</Button>
            <button type="button" className={textButtonClass} onClick={this.handleGoHome}>
              {t.page.toStart}
            </button>
          </div>
        </main>
      )
    }

    return this.props.children
  }
}

