import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

/** Keeps a single page's render error from blanking the whole app. AppLayout
 *  remounts this per route (via key), so navigating away clears the error. */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6">
          <h2 className="text-base font-semibold text-red-800">Something went wrong on this page</h2>
          <p className="mt-1 text-sm text-red-700">
            Try reloading. If it keeps happening, let an admin know which page you were on.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="mt-4 rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-red-700 ring-1 ring-red-200 hover:bg-red-100"
          >
            Reload page
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
